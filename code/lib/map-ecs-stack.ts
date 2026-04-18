import { Construct } from 'constructs';
import { StackProps, RemovalPolicy, Duration, CustomResource, CfnOutput, NestedStack } from 'aws-cdk-lib';
import { Bucket, BucketEncryption, BlockPublicAccess, BucketPolicy } from 'aws-cdk-lib/aws-s3';
import { Role, ServicePrincipal, PolicyStatement, Effect, ManagedPolicy, AnyPrincipal, PolicyDocument } from 'aws-cdk-lib/aws-iam';
import { Cluster, ContainerImage, LogDriver, FargateTaskDefinition, AwsLogDriverMode } from 'aws-cdk-lib/aws-ecs';
import { SecurityGroup } from 'aws-cdk-lib/aws-ec2';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Function as LambdaFunction, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { VpcConstruct } from './constructs/vpc-construct';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';

export interface MapEcsProps extends StackProps {
  /**
   * The name prefix for resources
   * @default 'sfw-map-ecs'
   */
  readonly namePrefix?: string;
  
  /**
   * The container image to use for the ECS task
   * @default 'public.ecr.aws/aws-containers/sfw-process-video:latest'
   */
  readonly containerImage?: string;
  
  /**
   * The CPU units for the Fargate task
   * @default 512
   */
  readonly taskCpu?: number;
  
  /**
   * The memory (in MB) for the Fargate task
   * @default 4096
   */
  readonly taskMemory?: number;
}

export class MapEcs extends NestedStack {
  public readonly outputBucket: Bucket;
  public readonly ecsCluster: Cluster;
  public readonly taskDefinition: FargateTaskDefinition;
  public readonly securityGroup: SecurityGroup;
  public readonly vpc: VpcConstruct;

  constructor(scope: Construct, id: string, props: MapEcsProps = {}) {
    super(scope, id, props);

    const {
      namePrefix = 'sfw-map-ecs',
      containerImage = 'public.ecr.aws/aws-containers/sfw-process-video:latest',
      taskCpu = 512,
      taskMemory = 4096,
    } = props;

    // Create VPC using the reusable construct
    this.vpc = new VpcConstruct(this, 'MapEcsVpc', {
      namePrefix: 'MapEcs',
      maxAzs: 2,
    });

    // Create S3 bucket for output
    this.outputBucket = new Bucket(this, `${namePrefix}-output-bucket`, {
      bucketName: `${namePrefix}-output-${this.account}`,
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Add bucket policy to enforce HTTPS
    const bucketPolicy = new BucketPolicy(this, 'OutputBucketPolicy', {
      bucket: this.outputBucket,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    bucketPolicy.document.addStatements(
      new PolicyStatement({
        sid: 'DenyInsecureConnections',
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ['s3:*'],
        resources: [
          this.outputBucket.bucketArn,
          `${this.outputBucket.bucketArn}/*`,
        ],
        conditions: {
          Bool: {
            'aws:SecureTransport': 'false',
          },
        },
      })
    );

    // Create IAM roles
    const taskExecutionRole = this.createTaskExecutionRole(namePrefix);
    const taskRole = this.createTaskRole(namePrefix);
    const stateMachineRole = this.createStateMachineRole(namePrefix, taskExecutionRole, taskRole);

    const stateMachine = new StateMachine(this, 'sfw-map-ecs-state-machine', {
      stateMachineName: 'sfw-map-ecs',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-map-ecs.json'),
      role: stateMachineRole
    });

    // Create custom resource for ECS service-linked role
    const ecsRoleCustomResource = this.createEcsServiceLinkedRoleCustomResource(namePrefix);

    // Create CloudWatch Log Group
    const logGroup = new LogGroup(this, 'EcsLogGroup', {
      logGroupName: `/aws/ecs/${namePrefix}`,
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Create ECS Cluster
    this.ecsCluster = new Cluster(this, 'Cluster', {
      clusterName: namePrefix,
      vpc: this.vpc.vpc,
      enableFargateCapacityProviders: true,
    });

    // Add dependency on custom resource to ensure service-linked role exists
    this.ecsCluster.node.addDependency(ecsRoleCustomResource);

    // Create Security Group
    this.securityGroup = new SecurityGroup(this, 'SecurityGroup', {
      vpc: this.vpc.vpc,
      description: `${namePrefix} Security Group`,
      allowAllOutbound: true,
    });

    // Create Task Definition
    this.taskDefinition = new FargateTaskDefinition(this, 'TaskDefinition', {
      family: `${namePrefix}TaskDefinition`,
      cpu: taskCpu,
      memoryLimitMiB: taskMemory,
      executionRole: taskExecutionRole,
      taskRole: taskRole,
    });

    // Add container to task definition
    const container = this.taskDefinition.addContainer('VideoProcessor', {
      image: ContainerImage.fromRegistry(containerImage),
      essential: true,
      logging: LogDriver.awsLogs({
        logGroup,
        streamPrefix: 'ecs',
        mode: AwsLogDriverMode.NON_BLOCKING,
      }),
    });

    // Apply removal policy to all resources
    this.applyRemovalPolicyToChildren(this);

    // Create outputs
    new CfnOutput(this, 'MapEcsClusterOutput', {
      value: this.ecsCluster.clusterArn,
      description: 'ECS Cluster ARN',
      exportName: `${namePrefix}-cluster-arn`,
    });

    new CfnOutput(this, 'MapEcsTaskDefinitionOutput', {
      value: this.taskDefinition.taskDefinitionArn,
      description: 'ECS Task Definition ARN',
      exportName: `${namePrefix}-task-definition-arn`,
    });

    new CfnOutput(this, 'MapEcsSubnet1Output', {
      value: this.vpc.privateSubnets[0],
      description: 'Private Subnet 1 ID',
      exportName: `${namePrefix}-subnet-1`,
    });

    new CfnOutput(this, 'MapEcsSubnet2Output', {
      value: this.vpc.privateSubnets[1],
      description: 'Private Subnet 2 ID',
      exportName: `${namePrefix}-subnet-2`,
    });

    new CfnOutput(this, 'MapEcsOutputBucketOutput', {
      value: this.outputBucket.bucketName,
      description: 'Output S3 Bucket Name',
      exportName: `${namePrefix}-output-bucket`,
    });

    new CfnOutput(this, 'MapEcsSecurityGroupOutput', {
      value: this.securityGroup.securityGroupId,
      description: 'Security Group ID',
      exportName: `${namePrefix}-security-group`,
    });
  }

  private createTaskExecutionRole(namePrefix: string): Role {
    const role = new Role(this, `${namePrefix}-task-execution-role`, {
      roleName: `${namePrefix}-task-execution-role`,
      assumedBy: new ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'Role to run an ECS task',
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonECSTaskExecutionRolePolicy')
      ],
      inlinePolicies: {
        EcrAccessPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: [
                'ecr-public:BatchCheckLayerAvailability',
                'ecr:BatchGetImage',
                'ecr-public:GetAuthorizationToken',
                'ecr:GetDownloadUrlForLayer',
                'ecr:GetAuthorizationToken'
              ],
              resources: ['*'],
            }),
          ],
        }),
        S3ManifestBucketAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              'logs:CreateLogStream',
              'logs:PutLogEvents',
            ],
            resources: [`arn:aws:logs:${this.region}:${this.account}:log-group:/aws/ecs/${namePrefix}:*`]
          })]
        })
      }
    });

    return role;
  }

  private createTaskRole(namePrefix: string): Role {
    const role = new Role(this, `${namePrefix}-task-role`, {
      roleName: `${namePrefix}-task-role`,
      assumedBy: new ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'Role assumed by task to perform its function',
      inlinePolicies: {
        StateMachineAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['states:*'],
            resources: [`arn:aws:states:${this.region}:${this.account}:*`]
          })]
        }),
        SsmAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              'ssm:DescribeParameters',
              'ssm:GetParameters',
            ],
            resources: [`arn:aws:ssm:${this.region}:${this.account}:*`]
          })]
        }),
        KmsAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['kms:Decrypt'],
            resources: [`arn:aws:kms:${this.region}:${this.account}:*`]
          })]
        }),
        EfsAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['elasticfilesystem:*'],
            resources: [`arn:aws:elasticfilesystem:${this.region}:${this.account}:*`]
          })]
        }),
        S3AccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              's3-object-lambda:*',
              's3:*',
            ],
            resources: ['arn:aws:s3:::*']
          })]
        })
      }
    });

    return role;
  }

  private createStateMachineRole(namePrefix: string, taskExecutionRole: Role, taskRole: Role): Role {
    const role = new Role(this, 'StateMachineExecutionRole', {
      roleName: `${namePrefix}-state-machine-role`,
      assumedBy: new ServicePrincipal('states.amazonaws.com'),
      description: 'StepFunctions execution role',
      inlinePolicies: {
        EcsTaskPassRolePolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['iam:PassRole'],
            resources: [taskExecutionRole.roleArn, taskRole.roleArn],
            conditions: {
              StringLike: {
                'iam:PassedToService': 'ecs-tasks.amazonaws.com',
              },
            }
          })]
        }),
        EcsRunTaskPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['ecs:RunTask'],
            resources: [`arn:aws:ecs:${this.region}:${this.account}:task-definition/*`]
          })]
        }),
        LogAndXrayPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              'logs:CreateLogDelivery',
              'logs:DeleteLogDelivery',
              'logs:DescribeLogGroups',
              'logs:DescribeResourcePolicies',
              'logs:GetLogDelivery',
              'logs:ListLogDeliveries',
              'logs:PutResourcePolicy',
              'logs:UpdateLogDelivery',
              'xray:GetSamplingRules',
              'xray:GetSamplingTargets',
              'xray:PutTelemetryRecords',
              'xray:PutTraceSegments',
            ],
            resources: ['*']
          })]
        })
      }
    });

    return role;
  }

  private createEcsServiceLinkedRoleCustomResource(namePrefix: string): CustomResource {
    // create role for Custom Resource Lambda Function
    const customResourceLambdaRole = new Role(this, `${namePrefix}-custom-resource-function-role`, {
      roleName: `${namePrefix}-custom-resource-function-role`,
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      inlinePolicies: {
        CreateEcsServiceLinkedRole: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['iam:CreateServiceLinkedRole'],
            resources: ['arn:aws:iam::*:role/aws-service-role/ecs.amazonaws.com/AWSServiceRoleForECS*'],
            conditions: {
              StringLike: {
                'iam:AWSServiceName': 'ecs.amazonaws.com',
              },
            }
          })]
        }),
        ManageEcsServiceLinkedRole: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              'iam:PassRole',
              'iam:PutRolePolicy',
              'iam:GetRole',
            ],
            resources: ['arn:aws:iam::*:role/aws-service-role/ecs.amazonaws.com/AWSServiceRoleForECS*']
          })]
        })
      },
    });

    // create log group for the lambda function
    const customResourceFunctionLogGroup = new LogGroup(this, `${namePrefix}-role-create-function-log-group`, {
      logGroupName: `/aws/lambda/${namePrefix}-role-create`,
      removalPolicy: RemovalPolicy.DESTROY
    });

    // Create Lambda function for custom resource
    const customResourceFunction = new LambdaFunction(this, `${namePrefix}-role-create-function`, {
      functionName: `${namePrefix}-role-create`,
      runtime: Runtime.NODEJS_22_X,
      role: customResourceLambdaRole,
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-map-ecs-role-creator'),
      timeout: Duration.minutes(5),
      memorySize: 1024,
      description: 'Creates ECS service-linked role if it does not exist',
      logGroup: customResourceFunctionLogGroup
    });

    // Create custom resource provider
    const provider = new Provider(this, 'EcsRoleCreateProvider', {
      onEventHandler: customResourceFunction,
      logRetention: RetentionDays.ONE_WEEK,
    });

    // Create custom resource
    const customResource = new CustomResource(this, 'EcsRoleCreateCustomResource', {
      serviceToken: provider.serviceToken,
      properties: {
        // Add a timestamp to force updates when needed
        Timestamp: Date.now().toString(),
      },
    });

    return customResource;
  }

  private applyRemovalPolicyToChildren(construct: Construct): void {
    construct.node.findAll().forEach((child) => {
      if (child.node.defaultChild) {
        const cfnResource = child.node.defaultChild as any;
        if (cfnResource.addDeletionOverride) {
          cfnResource.addDeletionOverride('DeletionPolicy', 'Delete');
        }
        if (cfnResource.cfnOptions) {
          cfnResource.cfnOptions.deletionPolicy = RemovalPolicy.DESTROY;
        }
      }
    });
  }
}
