import { Duration, NestedStack, StackProps, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { Table, BillingMode, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Bucket, BlockPublicAccess, BucketAccessControl } from 'aws-cdk-lib/aws-s3';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal, ManagedPolicy, Effect, AccountRootPrincipal } from 'aws-cdk-lib/aws-iam';
import { Key } from 'aws-cdk-lib/aws-kms';
import { Rule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';

export class GenAIDocProcessing extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Create S3 Bucket
    const s3Bucket = new Bucket(this, 'sfw-genai-doc-processing-input-bucket', {
      bucketName: `sfw-genai-doc-processing-input-${this.account}`,
      accessControl: BucketAccessControl.PRIVATE,
      eventBridgeEnabled: true,
      versioned: false,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY, // For development purposes
    });

    // Create DynamoDB Table
    const dynamoTable = new Table(this, 'sfw-genai-doc-contract-summary-table', {
      tableName: 'sfw-genai-doc-contract-summary',
      partitionKey: {
        name: 'doc-name',
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: 5,
      writeCapacity: 5,
      removalPolicy: RemovalPolicy.DESTROY, // For development purposes
    });

    // Create IAM Role for PDF Extract Lambda
    const pdfExtractLambdaRole = new Role(this, 'PDFExtractLambdaRole', {
      roleName: 'sfw-genai-doc-processing-pdf-extract-lambda-role',
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
        ManagedPolicy.fromAwsManagedPolicyName('AmazonTextractFullAccess'),
        ManagedPolicy.fromAwsManagedPolicyName('CloudWatchLogsFullAccess')
      ]
    });

    // Create Lambda Log Group
    const lambdaLogGroup = new LogGroup(this, 'sfw-genai-doc-processing-pdf-extract-log-group', {
      logGroupName: '/aws/lambda/sfw-genai-doc-processing-pdf-extract',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Create PDF Extract Lambda Function
    const pdfExtractLambda = new Function(this, 'sfw-genai-doc-processing-pdf-extract-function', {
      functionName: 'sfw-genai-doc-processing-pdf-extract',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-genai-doc-processing-pdf-extract'),
      role: pdfExtractLambdaRole,
      memorySize: 256,
      timeout: Duration.minutes(15),
      logGroup: lambdaLogGroup,
      description: 'PDF extract Lambda function',
      environment: {
        LOG_LEVEL: 'DEBUG',
      },
    });

    s3Bucket.grantRead(pdfExtractLambda);

    // Create IAM Role for PDF Extract Lambda
    const getSummaryCategoryLambdaRole = new Role(this, 'GetSummaryCategoryLambdaRole', {
      roleName: 'sfw-genai-doc-processing-get-summary-category-lambda-role',
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole')
      ]
    });

    // Create Lambda Log Group
    const lambdaLogGroup1 = new LogGroup(this, 'sfw-genai-doc-processing-get-summary-category-log-group', {
      logGroupName: '/aws/lambda/sfw-genai-doc-processing-get-summary-category',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Create PDF Extract Lambda Function
    const getSummaryCategoryLambda = new Function(this, 'sfw-genai-doc-processing-get-summary-category-function', {
      functionName: 'sfw-genai-doc-processing-get-summary-category',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-genai-doc-processing-get-summary-category'),
      role: getSummaryCategoryLambdaRole,
      memorySize: 256,
      timeout: Duration.minutes(15),
      logGroup: lambdaLogGroup1,
      description: 'Lambda function to extract summary and category from bedrock model response',
      environment: {
        LOG_LEVEL: 'DEBUG',
      },
    });

    // Create KMS Key
    const kmsKey = new Key(this, 'KMSKey', {
      description: 'Workshop KMS Key',
      enableKeyRotation: true,
      policy: new PolicyDocument({
        statements: [
          new PolicyStatement({
            sid: 'Enable IAM User Permissions',
            effect: Effect.ALLOW,
            principals: [new AccountRootPrincipal()],
            actions: ['kms:*'],
            resources: ['*'],
          }),
          new PolicyStatement({
            sid: 'Allow administration of the key',
            effect: Effect.ALLOW,
            principals: [new AccountRootPrincipal()],
            actions: [
              'kms:Create*',
              'kms:Delete*',
              'kms:Disable*',
              'kms:Describe*',
              'kms:Enable*',
              'kms:Get*',
              'kms:List*',
              'kms:Put*',
              'kms:Revoke*',
              'kms:UpdateAlias',
              'kms:ScheduleKeyDeletion',
              'kms:CancelKeyDeletion',
            ],
            resources: ['*'],
          }),
        ],
      }),
    });

    // Create Step Functions Role
    const stepFunctionsRole = new Role(this, 'sfw-genai-doc-processing-state-machine-role', {
      roleName: 'sfw-genai-doc-processing-state-machine-role',
      assumedBy: new ServicePrincipal('states.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('AmazonTextractFullAccess'),
        ManagedPolicy.fromAwsManagedPolicyName('AmazonEventBridgeFullAccess'),
        ManagedPolicy.fromAwsManagedPolicyName('SecretsManagerReadWrite'),
      ],
      inlinePolicies: {
        AllowKMSAccess: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['kms:*'],
              resources: ['*'],
            }),
          ],
        }),
        BedrockInvokeModelScopedAccess: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['bedrock:InvokeModel'],
              resources: [
                'arn:aws:bedrock:*::foundation-model/*',
                `arn:aws:bedrock:*:${NestedStack.of(this).account}:inference-profile/*`
              ],
            }),
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['aws-marketplace:ViewSubscriptions', 'aws-marketplace:Subscribe'],
              resources: ['*'], // Marketplace permissions typically require * resource
            })
          ],
        }),
      },
    });

    // Update KMS Key policy to allow Step Functions role
    kmsKey.addToResourcePolicy(
      new PolicyStatement({
        sid: 'Allow use of the key',
        effect: Effect.ALLOW,
        principals: [stepFunctionsRole],
        actions: [
          'kms:DescribeKey',
          'kms:Encrypt',
          'kms:Decrypt',
          'kms:ReEncrypt*',
          'kms:GenerateDataKey',
          'kms:GenerateDataKeyWithoutPlaintext',
        ],
        resources: ['*'],
      })
    );

    const stateMachine = new StateMachine(this, 'sfw-genai-doc-processing-state-machine', {
      stateMachineName: 'sfw-genai-doc-processing',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-genai-doc-processing.json'),
      role: stepFunctionsRole,
      definitionSubstitutions: {
        'PDFExtractLambdaFunction': pdfExtractLambda.functionArn
      }
    });

    s3Bucket.grantRead(stateMachine);
    dynamoTable.grantReadWriteData(stateMachine);
    pdfExtractLambda.grantInvoke(stateMachine);
    getSummaryCategoryLambda.grantInvoke(stateMachine);

    // Create EventBridge Role
    const eventBridgeRole = new Role(this, 'EventBridgeRole', {
      roleName: 'sfw-genai-doc-processing-eventbridge-role',
      assumedBy: new ServicePrincipal('events.amazonaws.com'),
      inlinePolicies: {
        AllowStartExecution: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['states:StartExecution'],
              resources: [stateMachine.stateMachineArn],
            }),
          ],
        }),
      },
    });

    // Create EventBridge Rule
    const eventRule = new Rule(this, 'EventBridgeRule', {
      eventPattern: {
        source: ['aws.s3'],
        detailType: ['Object Created'],
        detail: {
          bucket: {
            name: [s3Bucket.bucketName],
          },
        },
      },
    });

    eventRule.addTarget(
      new SfnStateMachine(stateMachine, {
        role: eventBridgeRole,
      })
    );

    // Outputs
    new CfnOutput(this, 'BucketName', {
      description: 'The name of the S3 bucket',
      value: s3Bucket.bucketName,
    });

    new CfnOutput(this, 'BucketArn', {
      description: 'The ARN of the S3 bucket',
      value: s3Bucket.bucketArn,
    });

    new CfnOutput(this, 'KeyId', {
      description: 'The KMS Key Id',
      value: kmsKey.keyId,
    });

    new CfnOutput(this, 'StateMachineArn', {
      description: 'The ARN of the Step Functions State Machine',
      value: stateMachine.stateMachineArn,
    });

    new CfnOutput(this, 'DynamoTableName', {
      description: 'The name of the DynamoDB table',
      value: dynamoTable.tableName,
    });
  }
}