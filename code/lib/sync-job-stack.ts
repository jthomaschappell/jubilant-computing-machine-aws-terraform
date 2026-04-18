import { NestedStack, StackProps, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { Vpc, IpAddresses, SubnetType, SecurityGroup, Peer, Port } from 'aws-cdk-lib/aws-ec2';
import { Role, ServicePrincipal, ManagedPolicy, CfnInstanceProfile, PolicyDocument, PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import { CfnComputeEnvironment, CfnJobDefinition, CfnJobQueue } from 'aws-cdk-lib/aws-batch';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';

export class SyncJob extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Create VPC
    const vpc = new Vpc(this, 'sfw-sync-job-vpc', {
      ipAddresses: IpAddresses.cidr('10.0.0.0/16'),
      maxAzs: 2,
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: 'Public',
          subnetType: SubnetType.PUBLIC,
        },
      ],
    });
    vpc.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Security Group
    const securityGroup = new SecurityGroup(this, 'sfw-sync-job-security-group', {
      vpc,
      description: 'A security group for region-agnostic Batch resources',
      allowAllOutbound: false,
    });
    securityGroup.addEgressRule(
      Peer.anyIpv4(),
      Port.tcp(80),
      'Allow HTTP outbound'
    );
    securityGroup.addEgressRule(
      Peer.anyIpv4(),
      Port.tcp(443),
      'Allow HTTPS outbound'
    );
    securityGroup.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create SNS Topic
    const snsTopic = new Topic(this, 'sfw-sync-job-topic', {
      topicName: 'sfw-sync-job',
    });

    snsTopic.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create ECS Instance Role
    const ecsInstanceRole = new Role(this, 'sfw-sync-job-ecs-instance-role', {
      roleName: 'sfw-sync-job-ecs-instance-role',
      assumedBy: new ServicePrincipal('ec2.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonEC2ContainerServiceforEC2Role')
      ],
    });

    ecsInstanceRole.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Instance Profile
    const instanceProfile = new CfnInstanceProfile(this, 'SyncJobIamInstanceProfile', {
      roles: [ecsInstanceRole.roleName],
    });
    instanceProfile.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Batch Service Role
    const batchServiceRole = new Role(this, 'sfw-sync-job-batch-service-role', {
      roleName: 'sfw-sync-job-batch-service-role',
      assumedBy: new ServicePrincipal('batch.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSBatchServiceRole'),
      ],
    });
    batchServiceRole.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Batch Compute Environment
    const computeEnvironment = new CfnComputeEnvironment(this, 'sfw-sync-job-compute-environment', {
      type: 'MANAGED',
      computeResources: {
        type: 'EC2',
        minvCpus: 0,
        desiredvCpus: 0,
        maxvCpus: 64,
        instanceTypes: ['optimal'],
        subnets: vpc.publicSubnets.map(subnet => subnet.subnetId),
        securityGroupIds: [securityGroup.securityGroupId],
        instanceRole: instanceProfile.attrArn,
      },
      serviceRole: batchServiceRole.roleArn,
    });
    computeEnvironment.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Job Definition
    const jobDefinition = new CfnJobDefinition(this, 'sfw-sync-job-definition', {
      type: 'container',
      containerProperties: {
        image: `137112412989.dkr.ecr.${this.region}.amazonaws.com/amazonlinux:latest`,
        vcpus: 2,
        memory: 2000,
        command: ['echo', 'Hello world'],
      },
      retryStrategy: {
        attempts: 1,
      },
    });
    jobDefinition.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Job Queue
    const jobQueue = new CfnJobQueue(this, 'sfw-sync-job-queue', {
      priority: 1,
      computeEnvironmentOrder: [
        {
          order: 1,
          computeEnvironment: computeEnvironment.ref,
        },
      ],
    });
    jobQueue.addDependency(computeEnvironment);
    jobQueue.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create Step Functions Execution Role
    const stepFunctionsRole = new Role(this, 'sfw-sync-job-state-machine-role', {
      roleName: 'sfw-sync-job-state-machine-role',
      assumedBy: new ServicePrincipal('states.amazonaws.com'),
      inlinePolicies: {
        SyncJobNotificationAccessPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: [
                'batch:SubmitJob',
                'batch:DescribeJobs',
                'batch:TerminateJob',
              ],
              resources: ['*'],
            }),
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: [
                'events:PutTargets',
                'events:PutRule',
                'events:DescribeRule',
              ],
              resources: [
                `arn:aws:events:${this.region}:${this.account}:rule/StepFunctionsGetEventsForBatchJobsRule`,
              ],
            }),
          ],
        }),
      },
    });
    stepFunctionsRole.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // Create State Machine
    const stateMachine = new StateMachine(this, 'sfw-sync-job-state-machine', {
        stateMachineName: 'sfw-sync-job',
        role: stepFunctionsRole,
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-sync-job.json'),
        definitionSubstitutions: {
            'jobQueueArn': jobQueue.ref,
            'jobDefinitionArn': jobDefinition.ref,
            'snsTopicArn': snsTopic.topicArn
        }
    });
    stateMachine.applyRemovalPolicy(RemovalPolicy.DESTROY);

    snsTopic.grantPublish(stateMachine);

    // Outputs
    new CfnOutput(this, 'StateMachineArn', {
      value: stateMachine.stateMachineArn,
      description: 'ARN of the Step Functions State Machine',
    });

    new CfnOutput(this, 'ExecutionInput', {
      value: '{}',
      description: 'Sample input to StartExecution',
    });

    new CfnOutput(this, 'SNSTopicArn', {
      value: snsTopic.topicArn,
      description: 'ARN of the SNS Topic',
    });

    new CfnOutput(this, 'BatchJobQueueArn', {
      value: jobQueue.ref,
      description: 'ARN of the Batch Job Queue',
    });

    new CfnOutput(this, 'BatchJobDefinitionArn', {
      value: jobDefinition.ref,
      description: 'ARN of the Batch Job Definition',
    });

  }
}
