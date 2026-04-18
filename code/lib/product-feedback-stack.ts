import { StackProps, NestedStack, RemovalPolicy, Duration, CfnOutput } from 'aws-cdk-lib';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { Function, Runtime, Code, Tracing } from 'aws-cdk-lib/aws-lambda';
import { StateMachine, StateMachineType, DefinitionBody, LogLevel } from 'aws-cdk-lib/aws-stepfunctions';
import { RestApi, EndpointType, MethodLoggingLevel, LogGroupLogDestination, AccessLogFormat, Cors, AwsIntegration, PassthroughBehavior } from 'aws-cdk-lib/aws-apigateway';
import { Role, ServicePrincipal, PolicyStatement, Effect, PolicyDocument } from 'aws-cdk-lib/aws-iam';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

export interface ProductFeedbackProps extends StackProps {
  verifiedEmail: string;
}

export class ProductFeedback extends NestedStack {
  constructor(scope: Construct, id: string, props: ProductFeedbackProps) {
    super(scope, id, props);

    // DynamoDB Table
    const feedbackTable = new Table(this, 'sfw-product-feedback-case-table', {
      tableName: 'sfw-product-feedback-case',
      partitionKey: {
        name: 'executionId',
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // CloudWatch Log Groups
    const stateMachineLogGroup = new LogGroup(this, 'ProdFeedbackStateMachineCWLogsGroup', {
      logGroupName: '/sfw-product-feedback/step-functions',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const apiGatewayLogGroup = new LogGroup(this, 'ProdFeedbackRestApiAccessCWLogsGroup', {
      logGroupName: '/sfw-product-feedback/api-gateway-access',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const lambdaLogGroup = new LogGroup(this, 'sfw-product-feedback-create-case-log-group', {
        logGroupName: '/aws/lambda/sfw-product-feedback-create-case',
        removalPolicy: RemovalPolicy.DESTROY
    });

    // Lambda Function
    const createCaseFunction = new Function(this, 'sfw-product-feedback-create-case-function', {
      functionName: 'sfw-product-feedback-create-case',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-product-feedback-create-case'),
      timeout: Duration.seconds(5),
      memorySize: 128,
      tracing: Tracing.ACTIVE,
      logGroup: lambdaLogGroup
    });

    // Step Functions State Machine Role
    const stateMachineRole = new Role(this, 'StateMachineRole', {
      assumedBy: new ServicePrincipal('states.amazonaws.com'),
      inlinePolicies: {
        ComprehendPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: [
                'comprehend:DetectSentiment',
                'comprehend:DetectEntities',
                'comprehend:DetectKeyPhrases',
                'comprehend:DetectLanguage',
                'comprehend:DetectSyntax',
              ],
              resources: ['*'],
            }),
          ],
        }),
        SESPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: [
                'ses:SendEmail',
                'ses:SendRawEmail',
                'ses:GetIdentityVerificationAttributes',
              ],
              resources: [`arn:aws:ses:${this.region}:${this.account}:identity/${props.verifiedEmail}`],
            }),
          ],
        }),
      },
    });

    // Step Functions State Machine
    const stateMachine = new StateMachine(this, 'sfw-product-feedback-state-machine', {
      stateMachineName: 'sfw-product-feedback',
      stateMachineType: StateMachineType.EXPRESS,
      definitionBody: DefinitionBody.fromString(JSON.stringify({
        QueryLanguage: 'JSONata',
        Comment: 'A description of my state machine',
        StartAt: 'Pass',
        States: {
          Pass: {
            Type: 'Pass',
            End: true,
          },
        },
      })),
      role: stateMachineRole,
      logs: {
        destination: stateMachineLogGroup,
        level: LogLevel.ALL,
        includeExecutionData: true,
      },
      tracingEnabled: true,
    });

    createCaseFunction.grantInvoke(stateMachine);
    feedbackTable.grantReadWriteData(stateMachine);

    // API Gateway Role
    const apiGatewayRole = new Role(this, 'ProdFeedbackRestApiRole', {
      roleName: 'sfw-product-feedback-api-role',
      assumedBy: new ServicePrincipal('apigateway.amazonaws.com'),
      inlinePolicies: {
        AllowSFNExec: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['states:StartSyncExecution'],
              resources: [stateMachine.stateMachineArn],
            }),
          ],
        }),
        AllowCWLogging: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: [
                'logs:CreateLogGroup',
                'logs:CreateLogStream',
                'logs:DescribeLogGroups',
                'logs:DescribeLogStreams',
                'logs:PutLogEvents',
                'logs:GetLogEvents',
                'logs:FilterLogEvents',
              ],
              resources: ['*'],
            }),
          ],
        }),
      },
    });

    // API Gateway
    const api = new RestApi(this, 'ProdFeedbackRestApi', {
      restApiName: 'sfw-product-feedback',
      description: 'Product feedback processing API',
      endpointConfiguration: {
        types: [EndpointType.REGIONAL],
      },
      deployOptions: {
        stageName: 'live',
        loggingLevel: MethodLoggingLevel.INFO,
        accessLogDestination: new LogGroupLogDestination(apiGatewayLogGroup),
        accessLogFormat: AccessLogFormat.custom(
          '$context.identity.sourceIp $context.identity.caller $context.identity.user [$context.requestTime] $context.httpMethod $context.resourcePath $context.protocol $context.status $context.responseLength $context.requestId'
        ),
        tracingEnabled: true,
      },
      defaultCorsPreflightOptions: {
        allowOrigins: Cors.ALL_ORIGINS,
        allowMethods: Cors.ALL_METHODS,
        allowHeaders: ['Content-Type', 'X-Amz-Date', 'Authorization', 'X-Api-Key'],
      },
    });

    // API Gateway Integration
    const stepFunctionsIntegration = new AwsIntegration({
      service: 'states',
      action: 'StartSyncExecution',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
        passthroughBehavior: PassthroughBehavior.WHEN_NO_TEMPLATES,
        requestTemplates: {
          'application/json': `{
            "input": "$util.escapeJavaScript($input.json('$'))",
            "name": "$context.requestId",
            "stateMachineArn": "${stateMachine.stateMachineArn}"
          }`,
        },
        integrationResponses: [
          {
            statusCode: '200',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': "'*'",
            },
            responseTemplates: {
              'application/json': '$util.parseJson($input.json(\'output\'))',
            },
          },
        ],
      },
    });

    // Add POST method to root resource
    api.root.addMethod('POST', stepFunctionsIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // Outputs
    new CfnOutput(this, 'TableName', {
      description: 'DynamoDB table name',
      value: feedbackTable.tableName,
    });

    new CfnOutput(this, 'CreateCaseFunctionAWSConsoleLink', {
      description: 'AWS Console link to the AWS Lambda function',
      value: `https://console.aws.amazon.com/lambda/home?#/functions/${createCaseFunction.functionName}`,
    });

    new CfnOutput(this, 'ProdFeedbackStateMachineArn', {
      description: 'Step Functions ARN',
      value: stateMachine.stateMachineArn,
    });

    new CfnOutput(this, 'ProdFeedbackStateMachineAWSConsoleLink', {
      description: 'AWS Console link to the Step Functions state machine',
      value: `https://console.aws.amazon.com/states/home?#/statemachines/view/${stateMachine.stateMachineArn}`,
    });

    new CfnOutput(this, 'ProdFeedbackRestApiId', {
      description: 'Solution API Gateway id',
      value: api.restApiId,
    });

    new CfnOutput(this, 'ProdFeedbackRestApiEndpoint', {
      description: 'Solution API Gateway endpoint',
      value: api.url,
    });

    new CfnOutput(this, 'ProdFeedbackRestApiAWSConsoleLink', {
      description: 'AWS Console link to the solution API Gateway endpoint',
      value: `https://console.aws.amazon.com/apigateway/home?#/apis/${api.restApiId}/resources/${api.restApiRootResourceId}`,
    });

  }
}
