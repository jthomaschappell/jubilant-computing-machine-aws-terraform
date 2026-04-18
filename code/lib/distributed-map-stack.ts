import { Duration, NestedStack, StackProps, RemovalPolicy, CustomResource, CfnOutput } from 'aws-cdk-lib';
import { Table, BillingMode, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Code, Function, Runtime, Tracing } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { PolicyStatement, Effect, Role, CompositePrincipal, AccountPrincipal, ServicePrincipal, PolicyDocument } from 'aws-cdk-lib/aws-iam';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';

export class DistributedMap extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Region mapping for manifest buckets
    const regionMap: { [key: string]: string } = {
      'us-east-1': 'ws-assets-prod-iad-r-iad-ed304a55c2ca1aee',
      'us-west-2': 'ws-assets-prod-iad-r-pdx-f3b3f9f1a7d6a3d0',
      'us-east-2': 'ws-assets-prod-iad-r-cmh-8d6e9c21a4dec77d',
      'eu-west-1': 'ws-assets-prod-iad-r-dub-85e3be25bd827406',
      'ap-southeast-1': 'ws-assets-prod-iad-r-sin-694a125e41645312',
      'ap-southeast-2': 'ws-assets-prod-iad-r-syd-b04c62a5f16f7b2e',
      'ca-central-1': 'ws-assets-prod-iad-r-yul-5c2977cd61bca1f3'
    };

    // define input and result S3 buckets
    const inputBucket = new Bucket(this, 'sfw-distributed-map-input-bucket', {
        bucketName: 'sfw-distributed-map-input-' + this.account,
        blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
        removalPolicy: RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
        encryption: BucketEncryption.S3_MANAGED
    });

    const resultBucket = new Bucket(this, 'sfw-distributed-map-results-bucket', {
        bucketName: 'sfw-distributed-map-results-' + this.account,
        blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
        removalPolicy: RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
        encryption: BucketEncryption.S3_MANAGED
    });

    // define results dynamodb table
    const resultsTable = new Table(this, 'sfw-distributed-map-results-table', {
        tableName: 'sfw-distributed-map-results',
        billingMode: BillingMode.PAY_PER_REQUEST,
        partitionKey: {
          name: "pk",
          type: AttributeType.STRING
        },
        removalPolicy: RemovalPolicy.DESTROY
    });

    const temperaturesFunctionLogGroup = new LogGroup(this, 'sfw-distributed-map-temperatures-log-group', {
      logGroupName: '/aws/lambda/sfw-distributed-map-temperatures',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const temperaturesFunction = new Function(this, 'sfw-distributed-map-temperatures-function', {
        functionName: 'sfw-distributed-map-temperatures',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.minutes(2),
        memorySize: 2048,
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-distributed-map-temperatures'),
        logGroup: temperaturesFunctionLogGroup,
        environment: {
            'INPUT_BUCKET_NAME': inputBucket.bucketName
        }
    });

    const reducerFunctionLogGroup = new LogGroup(this, 'sfw-distributed-map-reducer-log-group', {
      logGroupName: '/aws/lambda/sfw-distributed-map-reducer',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const reducerFunction = new Function(this, 'sfw-distributed-map-reducer-function', {
        functionName: 'sfw-distributed-map-reducer',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.minutes(2),
        memorySize: 2048,
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-distributed-map-reducer'),
        logGroup: reducerFunctionLogGroup,
        environment: {
            'RESULTS_BUCKET_NAME': resultBucket.bucketName,
            'RESULTS_DYNAMODB_TABLE_NAME': resultsTable.tableName
        }
    });

    inputBucket.grantRead(temperaturesFunction);
    resultBucket.grantReadWrite(reducerFunction);
    resultsTable.grantReadWriteData(reducerFunction);

    // create state machine
    const distributedMapStateMachine = new StateMachine(this, 'sfw-distributed-map-state-machine', {
        stateMachineName: 'sfw-distributed-map',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-distributed-map.json')
    });

    inputBucket.grantRead(distributedMapStateMachine);
    resultBucket.grantReadWrite(distributedMapStateMachine);
    temperaturesFunction.grantInvoke(distributedMapStateMachine);
    reducerFunction.grantInvoke(distributedMapStateMachine);

    distributedMapStateMachine.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['states:StartExecution'],
      resources: [`arn:aws:states:${this.region}:${this.account}:stateMachine:sfw-distributed-map`]
    }));

    const manifestBucket = regionMap[this.region] || regionMap['us-east-1'];

    // S3 Batch Role (create this BEFORE the custom resource function)
    const s3BatchRole = new Role(this, 'sfw-distributed-map-s3-batch-role', {
      roleName: 'sfw-distributed-map-s3-batch-role',
      assumedBy: new CompositePrincipal(
        new AccountPrincipal(this.account),
        new ServicePrincipal('batchoperations.s3.amazonaws.com')
      ),
      inlinePolicies: {
        S3InputBucketAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              's3:PutObject',
              's3:PutObjectAcl',
              's3:PutObjectTagging'
            ],
            resources: [`${inputBucket.bucketArn}/*`]
          })]
        }),
        S3NOAABucketAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              's3:GetObject',
              's3:GetObjectAcl',
              's3:GetObjectTagging',
              's3:ListBucket'
            ],
            resources: [
              'arn:aws:s3:::noaa-gsod-pds',
              'arn:aws:s3:::noaa-gsod-pds/*'
            ]
          })]
        }),
        S3ManifestBucketAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              's3:GetObject',
              's3:GetObjectVersion'
            ],
            resources: [
              `arn:aws:s3:::${manifestBucket}/9e0368c0-8c49-4bec-a210-8480b51a34ac/resources/noaa-gsod-pds-inventory.csv`
            ]
          })]
        })
      }
    });

    const loaderFunctionLogGroup = new LogGroup(this, 'sfw-distributed-map-create-s3-log-group', {
      logGroupName: '/aws/lambda/sfw-distributed-map-create-s3',
      removalPolicy: RemovalPolicy.DESTROY
    });

    // Custom Resource Lambda Function for S3 Batch Operations
    const s3CreateFunction = new Function(this, 'sfw-distributed-map-create-s3-function', {
      functionName: 'sfw-distributed-map-create-s3',
      runtime: Runtime.NODEJS_22_X,
      timeout: Duration.minutes(10),
      memorySize: 1024,
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-distributed-map-create-s3'),
      logGroup: loaderFunctionLogGroup,
      tracing: Tracing.ACTIVE,
      environment: {
        BUCKET_NAME: inputBucket.bucketName,
        MANIFEST_BUCKET: manifestBucket,
        ROLE_ARN: s3BatchRole.roleArn,
        ACCOUNT_ID: this.account
      }
    });

    // Grant permissions to S3 Create Function
    inputBucket.grantReadWrite(s3CreateFunction);
    s3CreateFunction.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        's3:GetObject',
        's3:GetObjectVersion',
        's3:ListBucket'
      ],
      resources: [
        'arn:aws:s3:::noaa-gsod-pds',
        'arn:aws:s3:::noaa-gsod-pds/*',
        `arn:aws:s3:::${manifestBucket}/*`
      ]
    }));
    s3CreateFunction.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        's3:CreateJob',
        's3:DescribeJob',
        's3:ListJobs',
        's3:UpdateJobPriority',
        's3:UpdateJobStatus'
      ],
      resources: ['*']
    }));
    s3CreateFunction.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['iam:PassRole'],
      resources: [s3BatchRole.roleArn]
    }));

    // Custom Resource with explicit dependency on the S3 batch role
    const s3CreateCustomResource = new CustomResource(this, 'sfw-distributed-map-create-custom-resource', {
      serviceToken: s3CreateFunction.functionArn,
      properties: {
        // Add a property that changes when we want to trigger updates
        Version: '1.0',
        BucketName: inputBucket.bucketName,
        ManifestBucket: manifestBucket,
        RoleArn: s3BatchRole.roleArn
      }
    });

    // Ensure the custom resource depends on the S3 batch role being fully created
    s3CreateCustomResource.node.addDependency(s3BatchRole);

    // Outputs
    new CfnOutput(this, 'DynamoDBTableName', {
      description: 'DynamoDB table name where final results are written',
      value: resultsTable.tableName
    });

    new CfnOutput(this, 'StateMachineInputBucket', {
      description: 'Bucket where the NOAA data will be copied, and where the analysis will read',
      value: inputBucket.bucketName
    });

    new CfnOutput(this, 'StateMachineResultsBucket', {
      description: 'Bucket where the distributed map run will write results',
      value: resultBucket.bucketName
    });

    new CfnOutput(this, 'S3BatchRoleArn', {
      description: 'ARN of the S3 batch operations role',
      value: s3BatchRole.roleArn
    });

    new CfnOutput(this, 'CustomResourceFunctionName', {
      description: 'Name of the custom resource Lambda function',
      value: s3CreateFunction.functionName
    });
  }
}