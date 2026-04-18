import { NestedStack, StackProps, Duration, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Table, BillingMode, AttributeType, ProjectionType } from 'aws-cdk-lib/aws-dynamodb';
import { Function, Runtime, Code, Tracing } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Bucket, BlockPublicAccess } from 'aws-cdk-lib/aws-s3';
import { Role, PolicyStatement, Effect, ServicePrincipal, PolicyDocument } from 'aws-cdk-lib/aws-iam';
import { StateMachine, DefinitionBody, LogLevel } from 'aws-cdk-lib/aws-stepfunctions';
import { RestApi, EndpointType, MethodLoggingLevel, LogGroupLogDestination, AccessLogFormat, Cors, AwsIntegration, PassthroughBehavior } from 'aws-cdk-lib/aws-apigateway';
import { WebSocketApi, WebSocketStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { WebSocketLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';

export class TextSummarization extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Parameters
    const logRetention = 7;

    // DynamoDB Tables
    const connectionsTable = new Table(this, 'sfw-text-summary-connections-table', {
      tableName: 'sfw-text-summary-connections',
      partitionKey: { name: 'ExecutionArn', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    connectionsTable.addGlobalSecondaryIndex({
      indexName: 'WSConnectionIndex',
      partitionKey: { name: 'WsClientId', type: AttributeType.STRING },
      projectionType: ProjectionType.KEYS_ONLY,
    });

    const resultsTable = new Table(this, 'sfw-text-summary-results-table', {
      tableName: 'sfw-text-summary-results',
      partitionKey: { name: 'ExecutionArn', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // S3 Bucket
    const synthesizeSpeechBucket = new Bucket(this, 'sfw-text-summary-synthesize-speech-bucket', {
      bucketName: `sfw-text-summary-synthesize-speech-${this.account}`,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // CloudWatch Log Groups
    const stateMachineLogGroup = new LogGroup(this, 'sfw-text-summarization-state-machine-log-group', {
      logGroupName: '/sfw-text-summarization/step-functions',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const restApiLogGroup = new LogGroup(this, 'sfw-text-summarization-api-gateway-log-group', {
      logGroupName: '/sfw-text-summarization/api-gateway-rest',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const websocketApiLogGroup = new LogGroup(this, 'sfw-text-summarization-api-gateway-websocket-log-group', {
      logGroupName: '/sfw-text-summarization/api-gateway-websocket',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const onConnectFunctionLogGroup = new LogGroup(this, 'sfw-text-summary-on-connect-log-group', {
        logGroupName: '/aws/lambda/sfw-text-summary-on-connect',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const sendResultFunctionLogGroup = new LogGroup(this, 'sfw-text-summary-send-result-log-group', {
        logGroupName: '/aws/lambda/sfw-text-summary-send-result',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const onDisconnectFunctionLogGroup = new LogGroup(this, 'sfw-text-summary-on-disconnect-log-group', {
        logGroupName: '/aws/lambda/sfw-text-summary-on-disconnect',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const signLinkFunctionLogGroup = new LogGroup(this, 'sfw-text-summary-sign-link-log-group', {
        logGroupName: '/aws/lambda/sfw-text-summary-sign-link',
        removalPolicy: RemovalPolicy.DESTROY
    });

    // Lambda Functions
    const onConnectFunction = new Function(this, 'sfw-text-summary-on-connect-function', {
      functionName: 'sfw-text-summary-on-connect',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.lambda_handler',
      code: Code.fromAsset('lambda/sfw-text-summary-on-connect'),
      timeout: Duration.seconds(10),
      memorySize: 128,
      tracing: Tracing.ACTIVE,
      environment: {
        CONNECTIONS_TABLE_NAME: connectionsTable.tableName,
      },
      logGroup: onConnectFunctionLogGroup
    });

    const sendResultFunction = new Function(this, 'sfw-text-summary-send-result-function', {
      functionName: 'sfw-text-summary-send-result',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.lambda_handler',
      code: Code.fromAsset('lambda/sfw-text-summary-send-result'),
      timeout: Duration.seconds(10),
      memorySize: 128,
      tracing: Tracing.ACTIVE,
      environment: {
        CONNECTIONS_TABLE_NAME: connectionsTable.tableName,
        RESULTS_TABLE_NAME: resultsTable.tableName,
        API_REGION: this.region,
      },
      logGroup: sendResultFunctionLogGroup
    });

    const onDisconnectFunction = new Function(this, 'sfw-text-summary-on-disconnect-function', {
      functionName: 'sfw-text-summary-on-disconnect',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.lambda_handler',
      code: Code.fromAsset('lambda/sfw-text-summary-on-disconnect'),
      timeout: Duration.seconds(10),
      memorySize: 128,
      tracing: Tracing.ACTIVE,
      environment: {
        TABLE_NAME: connectionsTable.tableName,
      },
      logGroup: onDisconnectFunctionLogGroup
    });

    const signLinkFunction = new Function(this, 'sfw-text-summary-sign-link-function', {
      functionName: 'sfw-text-summary-sign-link',
      runtime: Runtime.PYTHON_3_13,
      handler: 'index.lambda_handler',
      code: Code.fromAsset('lambda/sfw-text-summary-sign-link'),
      timeout: Duration.seconds(10),
      memorySize: 128,
      tracing: Tracing.ACTIVE,
      environment: {
        API_REGION: this.region,
      },
      logGroup: signLinkFunctionLogGroup
    });

    // Grant permissions to Lambda functions
    connectionsTable.grantReadWriteData(onConnectFunction);
    connectionsTable.grantReadWriteData(onDisconnectFunction);
    connectionsTable.grantReadData(sendResultFunction);
    resultsTable.grantReadData(sendResultFunction);
    synthesizeSpeechBucket.grantRead(signLinkFunction);

    // WebSocket API
    const websocketApi = new WebSocketApi(this, 'sfw-text-summary-websocket-api', {
      apiName: 'sfw-text-summary-websocket',
      routeSelectionExpression: '$request.body.action',
    });

    const websocketStage = new WebSocketStage(this, 'sfw-text-summary-websocket-api-stage', {
      webSocketApi: websocketApi,
      stageName: 'Prod',
      autoDeploy: true,
    });

    // Update send result function environment with WebSocket callback URL
    sendResultFunction.addEnvironment('WEBSOCKET_CALLBACK_URL', websocketStage.callbackUrl);

    // WebSocket integrations
    const connectIntegration = new WebSocketLambdaIntegration('ConnectIntegration', onConnectFunction);

    const disconnectIntegration = new WebSocketLambdaIntegration('DisconnectIntegration', onDisconnectFunction);

    websocketApi.addRoute('OpenConnection', {
      integration: connectIntegration,
    });

    websocketApi.addRoute('$disconnect', {
      integration: disconnectIntegration,
    });

    // Grant API Gateway permission to invoke Lambda functions
    onConnectFunction.grantInvoke(new ServicePrincipal('apigateway.amazonaws.com'));
    onDisconnectFunction.grantInvoke(new ServicePrincipal('apigateway.amazonaws.com'));

    // Grant send result function permission to post to WebSocket connections
    sendResultFunction.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['execute-api:ManageConnections'],
      resources: [`arn:${this.partition}:execute-api:${this.region}:${this.account}:${websocketApi.apiId}/*`],
    }));

    // Step Functions State Machine Role
    const stateMachineRole = new Role(this, 'sfw-text-summary-speech-synthesis-state-machine-role', {
      assumedBy: new ServicePrincipal('states.amazonaws.com'),
      inlinePolicies: {
        PollyAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              'polly:SynthesizeSpeech',
              'polly:StartSpeechSynthesisTask',
              'polly:GetSpeechSynthesisTask',
            ],
            resources: ['*']
          })]
        }),
        BedrockAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['bedrock:InvokeModel'],
            resources: [
              `arn:aws:bedrock:*::foundation-model/*`,
              `arn:aws:bedrock:*:${NestedStack.of(this).account}:inference-profile/*`
            ]
          }),
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['aws-marketplace:ViewSubscriptions', 'aws-marketplace:Subscribe'],
              resources: ['*'], // Marketplace permissions typically require * resource
            })]
        })
      }
    });

    // Step Functions State Machine
    const stateMachine = new StateMachine(this, 'sfw-text-summary-speech-synthesis-state-machine', {
      stateMachineName: 'sfw-text-summary-speech-synthesis',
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
      removalPolicy: RemovalPolicy.DESTROY,
    });

    synthesizeSpeechBucket.grantReadWrite(stateMachine);
    sendResultFunction.grantInvoke(stateMachine);
    signLinkFunction.grantInvoke(stateMachine);
    connectionsTable.grantReadWriteData(stateMachine);
    resultsTable.grantReadWriteData(stateMachine);

    // REST API Role
    const restApiRole = new Role(this, 'sfw-text-summary-api-role', {
      roleName: 'sfw-text-summary-api-role',
      assumedBy: new ServicePrincipal('apigateway.amazonaws.com'),
      inlinePolicies: {
        StateMachineAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
              'states:StartExecution',
              'states:ListExecutions',
            ],
            resources: [stateMachine.stateMachineArn]
          })]
        }),
        StateMachineDescribePolicy: new PolicyDocument({
          statements: [new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['states:DescribeExecution'],
            resources: [`arn:${this.partition}:states:${this.region}:${this.account}:execution:${stateMachine.stateMachineName}:*`]
          })]
        }),
        CloudWatchAccessPolicy: new PolicyDocument({
          statements: [new PolicyStatement({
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
            resources: ['*']
          })]
        })
      }
    });

    // REST API
    const restApi = new RestApi(this, 'sfw-text-summary-rest-api', {
      restApiName: 'sfw-text-summary-rest',
      endpointConfiguration: {
        types: [EndpointType.REGIONAL],
      },
      deployOptions: {
        stageName: 'live',
        loggingLevel: MethodLoggingLevel.INFO,
        accessLogDestination: new LogGroupLogDestination(restApiLogGroup),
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

    // REST API Resources and Methods
    const workflowsResource = restApi.root.addResource('workflows');

    // POST /workflows
    workflowsResource.addMethod('POST', new AwsIntegration({
      service: 'states',
      action: 'StartExecution',
      options: {
        credentialsRole: restApiRole,
        requestTemplates: {
          'application/json': `{
            "input": "$util.escapeJavaScript($input.json('$'))",
            "name": "$context.requestId",
            "stateMachineArn": "${stateMachine.stateMachineArn}"
          }`,
        },
        integrationResponses: [{
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': "'*'",
          },
          responseTemplates: {
            'application/json': `#set($inputRoot = $input.path('$'))
                {
                "workflow": {
                    "executionArn": "$inputRoot.executionArn",
                    "startDate": "$inputRoot.startDate"
                }
                }`,
          },
        }],
      },
    }), {
      methodResponses: [{
        statusCode: '200',
        responseParameters: {
          'method.response.header.Access-Control-Allow-Origin': true,
        },
      }],
    });

    // GET /workflows
    workflowsResource.addMethod('GET', new AwsIntegration({
      service: 'states',
      action: 'ListExecutions',
      options: {
        credentialsRole: restApiRole,
        requestTemplates: {
          'application/json': `{
            "stateMachineArn": "${stateMachine.stateMachineArn}"
          }`,
        },
        integrationResponses: [{
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': "'*'",
          },
          responseTemplates: {
            'application/json': `#set($inputRoot = $input.path('$.executions'))
            {
            "workflows": [
            #foreach($elem in $inputRoot)
            #set($stopDate = $elem.stopDate)
            {
                "status": "$elem.status",
                "executionArn": "$elem.executionArn",
                "startDate": "$elem.startDate"#if($stopDate && $stopDate != 0),
                "stopDate": "$elem.stopDate"
            #end
            }#if($foreach.hasNext),#end
            #end
            ]
            }`,
          },
        }],
      },
    }), {
      methodResponses: [{
        statusCode: '200',
        responseParameters: {
          'method.response.header.Access-Control-Allow-Origin': true,
        },
      }],
    });

    // GET /workflows/{id}
    const workflowIdResource = workflowsResource.addResource('{id}');
    workflowIdResource.addMethod('GET', new AwsIntegration({
      service: 'states',
      action: 'DescribeExecution',
      options: {
        credentialsRole: restApiRole,
        requestTemplates: {
          'application/json': `{
            "executionArn": "$input.params('id')"
          }`,
        },
        integrationResponses: [{
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': "'*'",
          },
          responseTemplates: {
            'application/json': `#set($inputRoot = $input.path('$'))
            {
            "workflow": {
            #set($stopDate = $inputRoot.stopDate)
            #set($status = $inputRoot.status)
            #set($in = $util.parseJson($inputRoot.input))
            #set($out = $util.parseJson($inputRoot.output))
                "status": "$status",
                "executionArn": "$inputRoot.executionArn",
                "startDate": "$inputRoot.startDate"#if($stopDate && $stopDate != 0),
                "stopDate": "$stopDate"#end#if($status && $status == 'SUCCEEDED'),
                "workflowDetails": {
                "input_text": "$in.text",
                "summary_text": "$out.result_item.SummaryText",
                "audio_summary_link": "$out.result_item.AudioSummaryLink"
                }
            #end
            }
            }`,
          },
        }],
      },
    }), {
      methodResponses: [{
        statusCode: '200',
        responseParameters: {
          'method.response.header.Access-Control-Allow-Origin': true,
        },
      }],
    });

    // outputs
    new CfnOutput(this, 'StateMachineArn', {
      description: 'Step Functions ARN',
      value: stateMachine.stateMachineArn,
    });

    new CfnOutput(this, 'RestApiId', {
      description: 'REST API Gateway id',
      value: restApi.restApiId,
    });

    new CfnOutput(this, 'RestApiEndpoint', {
      description: 'REST API Gateway endpoint',
      value: restApi.url,
    });

    new CfnOutput(this, 'WebsocketEndpoint', {
      description: 'Websocket API Gateway endpoint',
      value: websocketStage.url,
    });

    new CfnOutput(this, 'SynthesizeSpeechBucketName', {
      description: 'S3 bucket name',
      value: synthesizeSpeechBucket.bucketName,
    });

  }
}
