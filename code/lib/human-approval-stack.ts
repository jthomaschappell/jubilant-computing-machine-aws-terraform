import { Duration, RemovalPolicy, NestedStack, StackProps } from 'aws-cdk-lib';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { RestApi, EndpointType, Integration, IntegrationType, AuthorizationType, Deployment, Stage } from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';

export class HumanApproval extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const humanApprovalFunctionLogGroup = new LogGroup(this, 'sfw-human-approval-function-log-group', {
      logGroupName: '/aws/lambda/sfw-human-approval',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const humanApprovalFunction = new Function(this, 'sfw-human-approval-function', {
        functionName: 'sfw-human-approval',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-human-approval'),
        logGroup: humanApprovalFunctionLogGroup
    });

    const humanApprovalApi = new RestApi(this, 'sfw-human-approval-api', {
        restApiName: 'sfw-human-approval',
        description: 'Human approval API',
        endpointConfiguration: {
            types: [EndpointType.REGIONAL]
        }
    });

    const apiResource = humanApprovalApi.root.addResource('execution');

    const apiIntegration = new Integration({
        type: IntegrationType.AWS,
        integrationHttpMethod: 'POST',
        uri: 'arn:aws:apigateway:' + this.region + ':lambda:path/2015-03-31/functions/' + humanApprovalFunction.functionArn + '/invocations',
        options: {
            requestTemplates: {
                'application/json': `{
                    "body" : $input.json('$'),
                    "headers": {
                        #foreach($header in $input.params().header.keySet())
                        "$header": "$util.escapeJavaScript($input.params().header.get($header))" #if($foreach.hasNext),#end

                        #end
                    },
                    "method": "$context.httpMethod",
                    "params": {
                        #foreach($param in $input.params().path.keySet())
                        "$param": "$util.escapeJavaScript($input.params().path.get($param))" #if($foreach.hasNext),#end

                        #end
                    },
                    "query": {
                        #foreach($queryParam in $input.params().querystring.keySet())
                        "$queryParam": "$util.escapeJavaScript($input.params().querystring.get($queryParam))" #if($foreach.hasNext),#end

                        #end
                    }  
                }`
            },
            integrationResponses: [
                {
                    statusCode: '302',
                    responseParameters: {
                        'method.response.header.Location': "integration.response.body.headers.Location"
                    }
                }
            ]
        }
    });

    const apiMethod = apiResource.addMethod('GET', apiIntegration, {
        authorizationType: AuthorizationType.NONE,
        methodResponses: [
            {
                statusCode: '302',
                responseParameters: {
                    'method.response.header.Location': true
                }
            }
        ]
    });

    const apiDeployment = new Deployment(this, 'sfw-human-approval-deployment', {api: humanApprovalApi});

    const apiStage = new Stage(this, 'states', {
        deployment: apiDeployment,
        stageName: 'states',
        description: 'Human approval API stage'
    });

    humanApprovalFunction.addPermission('PermitAPIGInvocation', {
        principal: new iam.ServicePrincipal('apigateway.amazonaws.com'),
        sourceArn: humanApprovalApi.arnForExecuteApi('*')
    });

    const humanApprovalTopic = new Topic(this, 'sfw-human-approval-topic', {
        topicName: 'sfw-human-approval'
    });

    const humanApprovalSendEmailFunctionLogGroup = new LogGroup(this, 'sfw-human-approval-send-email-function-log-group', {
      logGroupName: '/aws/lambda/sfw-human-approval-send-email',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const humanApprovalSendEmailFunction = new Function(this, 'sfw-human-approval-send-email-function', {
        functionName: 'sfw-human-approval-send-email',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-human-approval-send-email'),
        logGroup: humanApprovalSendEmailFunctionLogGroup,
        environment: {
            'SNS_TOPIC': humanApprovalTopic.topicArn
        }
    });

    const humanApprovalStateMachine = new StateMachine(this, 'sfw-human-approval-state-machine', {
        stateMachineName: 'sfw-human-approval',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-human-approval.json'),
        definitionSubstitutions: {
            'HumanApprovalSendEmailFunction': humanApprovalSendEmailFunction.functionArn,
            'APIGatewayEndpoint': 'https://' + humanApprovalApi.restApiId + '.execute-api.' + this.region +'.amazonaws.com/states'
        }
    });

    humanApprovalSendEmailFunction.grantInvoke(humanApprovalStateMachine);
    humanApprovalTopic.grantPublish(humanApprovalSendEmailFunction);
    humanApprovalStateMachine.grantTaskResponse(humanApprovalFunction);
  }
}