import { StackProps, NestedStack, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { Bucket, BucketAccessControl, BlockPublicAccess } from 'aws-cdk-lib/aws-s3';
import * as iam from 'aws-cdk-lib/aws-iam';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import {StateMachine, StateMachineType, LogLevel, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { RestApi, EndpointType, MethodLoggingLevel, LogGroupLogDestination, AccessLogFormat, Cors, AwsIntegration } from 'aws-cdk-lib/aws-apigateway';
import { Construct } from 'constructs';

export interface LangTranslationProps extends StackProps {
  targetLanguage?: string;
  verifiedEmail: string;
}

export class LangTranslation extends NestedStack {
  public readonly s3BucketName: string;
  public readonly stateMachineArn: string;
  public readonly restApiId: string;
  public readonly restApiEndpoint: string;

  constructor(scope: Construct, id: string, props: LangTranslationProps) {
    super(scope, id, props);

    const targetLanguage = props.targetLanguage || 'en';
    const verifiedEmail = props.verifiedEmail;

    // S3 Bucket for storing translation outputs
    const langTranslationBucket = new Bucket(this, 'sfw-lang-translation-output-bucket', {
      bucketName: `sfw-lang-translation-output-${this.account}`,
      accessControl: BucketAccessControl.PRIVATE,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // CloudWatch Log Groups
    const stateMachineLogGroup = new LogGroup(this, 'sfw-language-translation-state-machine-log-group', {
      logGroupName: '/sfw-language-translation/step-functions',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const apiGatewayLogGroup = new LogGroup(this, 'sfw-language-translation-api-log-group', {
      logGroupName: '/sfw-language-translation/api-gateway-access',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // IAM Role for Step Functions
    const stepFunctionsRole = new iam.Role(this, 'sfw-language-translation-state-machine-role', {
      assumedBy: new iam.ServicePrincipal('states.amazonaws.com'),
      inlinePolicies: {
        ComprehendPolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: [
                'comprehend:DetectDominantLanguage',
                'comprehend:DetectSentiment',
                'comprehend:DetectEntities',
                'comprehend:DetectKeyPhrases',
                'comprehend:DetectSyntax',
              ],
              resources: ['*'],
            }),
          ],
        }),
        SESPolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: [
                'ses:SendEmail',
                'ses:SendRawEmail',
              ],
              resources: [`arn:aws:ses:${this.region}:${this.account}:identity/${verifiedEmail}`],
            }),
          ],
        }),
        TranslatePolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ['translate:TranslateText'],
              resources: ['*'],
            }),
          ],
        })
      }
    });

    // Step Functions State Machine (simplified definition for now)
    const stateMachine = new StateMachine(this, 'sfw-language-translation-state-machine', {
      stateMachineName: 'sfw-language-translation',
      stateMachineType: StateMachineType.STANDARD,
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
      role: stepFunctionsRole,
      logs: {
        destination: stateMachineLogGroup,
        level: LogLevel.ALL,
        includeExecutionData: true,
      },
      tracingEnabled: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    langTranslationBucket.grantReadWrite(stateMachine);

    // IAM Role for API Gateway
    const apiGatewayRole = new iam.Role(this, 'sfw-language-translation-api-gateway-role', {
      roleName: 'sfw-language-translation-api-role',
      assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonAPIGatewayPushToCloudWatchLogs'),
      ],
      inlinePolicies: {
        AllowSFNStartListExecution: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: [
                'states:StartExecution',
                'states:ListExecutions',
                'states:SendTaskSuccess',
                'states:SendTaskFailure',
              ],
              resources: [stateMachine.stateMachineArn],
            }),
          ],
        }),
        AllowSFNStopDescribeExecution: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: [
                'states:DescribeExecution',
                'states:StopExecution',
              ],
              resources: [`arn:${this.partition}:states:${this.region}:${this.account}:execution:${stateMachine.stateMachineName}:*`],
            }),
          ],
        }),
      }
    });

    // API Gateway REST API
    const api = new RestApi(this, 'sfw-language-translation-api', {
      restApiName: 'sfw-language-translation',
      description: 'Language Translation API',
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

    // API Gateway integrations
    const stepFunctionsIntegration = new AwsIntegration({
      service: 'states',
      action: 'StartExecution',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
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
              'application/json': `#set($inputRoot = $input.path('$'))
              {
                "workflow": {
                  "executionArn": "$inputRoot.executionArn",
                  "startDate": "$inputRoot.startDate"
                }
              }`,
            },
          },
        ],
      },
    });

    const listExecutionsIntegration = new AwsIntegration({
      service: 'states',
      action: 'ListExecutions',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
        requestTemplates: {
          'application/json': `{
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
          },
        ],
      },
    });

    const describeExecutionIntegration = new AwsIntegration({
      service: 'states',
      action: 'DescribeExecution',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
        requestTemplates: {
          'application/json': `{
            "executionArn": "$input.params('id')"
          }`,
        },
        integrationResponses: [
          {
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
              #set($output = $util.parseJson($inputRoot.output))
                  "status": "$status",
                  "executionArn": "$inputRoot.executionArn",
                  "startDate": "$inputRoot.startDate"#if($stopDate && $stopDate != 0),
                  "stopDate": "$stopDate"#end#if($status && $status == 'SUCCEEDED'),
                  "workflowDetails": {
                    "sourceText": "$output.source.text",
                    "sourceLanguageCode": "$output.source.languageCode",
                    "targetText": "$output.target.text",
                    "targetLanguageCode": "$output.target.languageCode"
                  }
              #end
                }
              }`,
            },
          },
        ],
      },
    });

    const stopExecutionIntegration = new AwsIntegration({
      service: 'states',
      action: 'StopExecution',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
        requestTemplates: {
          'application/json': `{
            "executionArn": "$input.params('id')"
          }`,
        },
        integrationResponses: [
          {
            statusCode: '200',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': "'*'",
            },
            responseTemplates: {
              'application/json': `#set($inputRoot = $input.path('$'))
              {
                "workflow": {
                  "executionArn": "$input.params('id')",
                  "stopDate": "$inputRoot.stopDate"
                }
              }`,
            },
          },
        ],
      },
    });

    const sendTaskSuccessIntegration = new AwsIntegration({
      service: 'states',
      action: 'SendTaskSuccess',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
        requestTemplates: {
          'application/json': `{
            "output": "{\\"detection\\": \\"confirmed\\"}",
            "taskToken": "$input.params('proxy')"
          }`,
        },
        integrationResponses: [
          {
            statusCode: '200',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': "'*'",
            },
            responseTemplates: {
              'application/json': '{}',
            },
          },
        ],
      },
    });

    const sendTaskFailureIntegration = new AwsIntegration({
      service: 'states',
      action: 'SendTaskFailure',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: apiGatewayRole,
        requestTemplates: {
          'application/json': `{
            "cause": "{\\"detection\\": \\"rejected\\"}",
            "taskToken": "$input.params('proxy')"
          }`,
        },
        integrationResponses: [
          {
            statusCode: '200',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': "'*'",
            },
            responseTemplates: {
              'application/json': '{}',
            },
          },
        ],
      },
    });

    // API Gateway resources and methods
    const workflowsResource = api.root.addResource('workflows');
    
    // POST /workflows
    workflowsResource.addMethod('POST', stepFunctionsIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // GET /workflows
    workflowsResource.addMethod('GET', listExecutionsIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // /workflows/{id}
    const workflowIdResource = workflowsResource.addResource('{id}');
    
    // GET /workflows/{id}
    workflowIdResource.addMethod('GET', describeExecutionIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // DELETE /workflows/{id}
    workflowIdResource.addMethod('DELETE', stopExecutionIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // /respond/confirm/{proxy+}
    const respondResource = api.root.addResource('respond');
    const confirmResource = respondResource.addResource('confirm');
    const confirmProxyResource = confirmResource.addResource('{proxy+}');
    
    confirmProxyResource.addMethod('GET', sendTaskSuccessIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // /respond/reject/{proxy+}
    const rejectResource = respondResource.addResource('reject');
    const rejectProxyResource = rejectResource.addResource('{proxy+}');
    
    rejectProxyResource.addMethod('GET', sendTaskFailureIntegration, {
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    // outputs
    new CfnOutput(this, 'S3BucketName', {
      description: 'Amazon S3 bucket name',
      value: langTranslationBucket.bucketName,
    });

    new CfnOutput(this, 'StateMachineArn', {
      description: 'Step Functions state machine ARN',
      value: stateMachine.stateMachineArn,
    });

    new CfnOutput(this, 'RestApiId', {
      description: 'API Gateway id',
      value: api.restApiId,
    });

    new CfnOutput(this, 'RestApiEndpoint', {
      description: 'API Gateway endpoint',
      value: api.url,
    });
  }
}
