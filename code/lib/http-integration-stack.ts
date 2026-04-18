import { NestedStack, StackProps, Duration, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { UserPool, OAuthScope } from 'aws-cdk-lib/aws-cognito';
import { RestApi, EndpointType, CognitoUserPoolsAuthorizer, LambdaIntegration, AuthorizationType } from 'aws-cdk-lib/aws-apigateway';
import { Function, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal, ManagedPolicy, Effect, CompositePrincipal } from 'aws-cdk-lib/aws-iam';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Bucket, BucketAccessControl, BlockPublicAccess } from 'aws-cdk-lib/aws-s3';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { Rule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';

export class HttpIntegration extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Cognito User Pool
    const userPool = new UserPool(this, 'sfw-http-integration-user-pool', {
      userPoolName: 'sfw-http-integration-user-pool',
      signInAliases: {
        email: true,
      },
      signInCaseSensitive: false,
    });

    // Cognito Resource Server
    const resourceServer = userPool.addResourceServer('sfw-http-integration-resource-server', {
      identifier: 'credit-rating',
      userPoolResourceServerName: 'HTTP integration module resource server',
      scopes: [
        {
          scopeName: 'get-score',
          scopeDescription: 'Retrieve Credit Rating',
        },
      ],
    });

    // Create the OAuth scope
    const getScoreScope = OAuthScope.resourceServer(resourceServer, {
      scopeName: 'get-score',
      scopeDescription: 'Retrieve Credit Rating',
    });

    // Cognito User Pool Client
    const userPoolClient = userPool.addClient('sfw-http-integration-user-pool-client', {
      generateSecret: true,
      oAuth: {
        flows: {
          clientCredentials: true,
        },
        scopes: [getScoreScope],
      },
      accessTokenValidity: Duration.minutes(60),
      authFlows: {
        userPassword: false,
        userSrp: false,
        adminUserPassword: false,
        custom: false,
      },
    });

    // Cognito User Pool Domain
    const userPoolDomain = userPool.addDomain('sfw-http-integration-user-pool-domain', {
      cognitoDomain: {
        domainPrefix: `http-integration-${this.account}`,
      },
    });

    // Lambda function for credit score
    const creditScoreLambdaRole = new Role(this, 'sfw-http-integration-credit-score-lambda-role', {
      roleName: 'sfw-http-integration-credit-score-lambda-role',
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
      ],
    });

    // Lambda Log Group
    const lambdaLogGroup = new LogGroup(this, 'sfw-http-integration-credit-score-log-group', {
      logGroupName: '/aws/lambda/sfw-http-integration-credit-score',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const creditScoreFunction = new Function(this, 'sfw-http-integration-credit-score-function', {
      functionName: 'sfw-http-integration-credit-score',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-http-integration-credit-score'),
      role: creditScoreLambdaRole,
      memorySize: 128,
      description: 'Credit Rating Lambda function',
      logGroup: lambdaLogGroup
    });

    // API Gateway
    const api = new RestApi(this, 'sfw-http-integration-api', {
      restApiName: 'sfw-http-integration',
      description: 'Step Functions Workshop Mock External HTTP Credit Score API',
      endpointConfiguration: {
        types: [EndpointType.REGIONAL],
      },
    });

    // API Gateway Log Group
    const apiLogGroup = new LogGroup(this, 'sfw-http-integration-api-log-group', {
      logGroupName: '/aws/apigateway/http-integration',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Cognito Authorizer
    const authorizer = new CognitoUserPoolsAuthorizer(this, 'sfw-http-integration-cognito-authorizer', {
      cognitoUserPools: [userPool],
      authorizerName: 'CognitoAuthorizer',
    });

    // API Gateway Method
    api.root.addMethod('GET', new LambdaIntegration(creditScoreFunction), {
      authorizationType: AuthorizationType.COGNITO,
      authorizer: authorizer,
      authorizationScopes: ['credit-rating/get-score'],
      requestParameters: {
        'method.request.header.Authorization': true,
      },
    });

    // S3 Bucket
    const bucket = new Bucket(this, 'sfw-http-integration-bucket', {
      bucketName: `sfw-http-integration-input-${this.account}`,
      accessControl: BucketAccessControl.PRIVATE,
      eventBridgeEnabled: true,
      versioned: false,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // DynamoDB Table
    const table = new Table(this, 'sfw-http-integration-table', {
      tableName: 'sfw-http-integration-credit-rating',
      partitionKey: {
        name: 'ID',
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: 5,
      writeCapacity: 5,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Step Functions Role
    const stepFunctionsRole = new Role(this, 'sfw-http-integration-state-machine-role', {
      roleName: 'sfw-http-integration-state-machine-role',
      assumedBy: new ServicePrincipal('states.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
        ManagedPolicy.fromAwsManagedPolicyName('AWSStepFunctionsFullAccess'),
        ManagedPolicy.fromAwsManagedPolicyName('AmazonEventBridgeFullAccess'),
        ManagedPolicy.fromAwsManagedPolicyName('SecretsManagerReadWrite')
      ],
    });

    // Step Functions State Machine
    const stateMachine = new StateMachine(this, 'HttpIntegrationStateMachine', {
      stateMachineName: 'sfw-http-integration',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-http-integration.json'),
      role: stepFunctionsRole,
      definitionSubstitutions: {
        'tableName': table.tableName
      }
    });

    bucket.grantReadWrite(stateMachine);
    table.grantReadWriteData(stateMachine);

    // EventBridge Role
    const eventBridgeRole = new Role(this, 'sfw-http-integration-event-bridge-role', {
      roleName: 'sfw-http-integration-event-bridge-role',
      assumedBy: new CompositePrincipal(
        new ServicePrincipal('events.amazonaws.com'),
        new ServicePrincipal('states.amazonaws.com')
      ),
      inlinePolicies: {
        AllowStartExecution: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['states:StartExecution'],
              resources: ['*'],
            }),
          ],
        }),
      },
    });

    // EventBridge Rule
    const eventRule = new Rule(this, 'sfw-http-integration-event-bridge-rule', {
      eventPattern: {
        source: ['aws.s3'],
        detailType: ['Object Created'],
        detail: {
          bucket: {
            name: [bucket.bucketName],
          },
        },
      },
      targets: [
        new SfnStateMachine(stateMachine, {
          role: eventBridgeRole,
        }),
      ],
    });

    // Outputs
    new CfnOutput(this, 'BucketName', {
      description: 'The name of the S3 bucket',
      value: bucket.bucketName,
    });

    new CfnOutput(this, 'BucketArn', {
      description: 'The ARN of the S3 bucket',
      value: bucket.bucketArn,
    });

    new CfnOutput(this, 'HttpIntegrationStateMachineArn', {
      description: 'The ARN of the Step Functions state machine',
      value: stateMachine.stateMachineArn,
    });

    new CfnOutput(this, 'StepFunctionsRoleArn', {
      description: 'The ARN of the Step Functions role',
      value: stepFunctionsRole.roleArn,
    });

    new CfnOutput(this, 'EventBridgeRuleArn', {
      description: 'The ARN of the EventBridge rule',
      value: eventRule.ruleArn,
    });

    new CfnOutput(this, 'EventBridgeRoleArn', {
      description: 'The ARN of the EventBridge role',
      value: eventBridgeRole.roleArn,
    });

    new CfnOutput(this, 'DynamoDBTableArn', {
      description: 'The ARN of the DynamoDB table',
      value: table.tableArn,
    });

    new CfnOutput(this, 'CognitoUserpoolArn', {
      description: 'The ARN of the Cognito User Pool',
      value: userPool.userPoolArn,
    });

    new CfnOutput(this, 'ApiGatewayUrl', {
      description: 'The URL of the API Gateway',
      value: api.url,
    });

    new CfnOutput(this, 'CognitoUserPoolId', {
      description: 'The ID of the Cognito User Pool',
      value: userPool.userPoolId,
    });

    new CfnOutput(this, 'CognitoUserPoolClientId', {
      description: 'The ID of the Cognito User Pool Client',
      value: userPoolClient.userPoolClientId,
    });

    new CfnOutput(this, 'CognitoDomainUrl', {
      description: 'The URL of the Cognito Domain',
      value: `https://${userPoolDomain.domainName}.auth.${this.region}.amazoncognito.com`,
    });

  }
}
