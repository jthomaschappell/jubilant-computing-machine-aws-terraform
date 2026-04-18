import { Duration, NestedStack, StackProps, RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Role, ServicePrincipal, PolicyStatement, Effect, PolicyDocument, ManagedPolicy, AnyPrincipal } from 'aws-cdk-lib/aws-iam';
import { RestApi, MockIntegration } from 'aws-cdk-lib/aws-apigateway';
import { StateMachine, DefinitionBody, StateMachineType, LogLevel } from 'aws-cdk-lib/aws-stepfunctions';

export class ParallelState extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const sumFunctionLogGroup = new LogGroup(this, 'sfw-parallel-state-sum-log-group', {
      logGroupName: '/aws/lambda/sfw-parallel-state-sum',
      removalPolicy: RemovalPolicy.DESTROY
    });
    
    const sumFunction = new Function(this, 'sfw-parallel-state-sum', {
        functionName: 'sfw-parallel-state-sum',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: sumFunctionLogGroup,
        code: Code.fromAsset('lambda/sfw-parallel-state-sum')
    });

    const avgFunctionLogGroup = new LogGroup(this, 'sfw-parallel-state-avg-log-group', {
      logGroupName: '/aws/lambda/sfw-parallel-state-avg',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const avgFunction = new Function(this, 'sfw-parallel-state-avg', {
        functionName: 'sfw-parallel-state-avg',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: avgFunctionLogGroup,
        code: Code.fromAsset('lambda/sfw-parallel-state-avg')
    });

    const maxMinFunctionLogGroup = new LogGroup(this, 'sfw-parallel-state-max-min-log-group', {
      logGroupName: '/aws/lambda/sfw-parallel-state-max-min',
      removalPolicy: RemovalPolicy.DESTROY
    });
    
    const maxMinFunction = new Function(this, 'sfw-parallel-state-max-min', {
        functionName: 'sfw-parallel-state-max-min',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: maxMinFunctionLogGroup,
        code: Code.fromAsset('lambda/sfw-parallel-state-max-min')
    });

    const parallelStateMachineLogGroup = new LogGroup(this, 'sfw-parallel-state-state-machine-log-group', {
        logGroupName: '/sfw/sfw-parallel-state',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const parallelStateStateMachine = new StateMachine(this, 'sfw-parallel-state-state-machine', {
        stateMachineName: 'sfw-parallel-state',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-parallel-state.json'),
        stateMachineType: StateMachineType.EXPRESS,
        logs: {
            destination: parallelStateMachineLogGroup,
            level: LogLevel.ALL
        },
        tracingEnabled: true
    });

    sumFunction.grantInvoke(parallelStateStateMachine);
    avgFunction.grantInvoke(parallelStateStateMachine);
    maxMinFunction.grantInvoke(parallelStateStateMachine);

    // API Gateway Role
    const apiGatewayRole = new Role(this, 'sfw-parallel-state-api-role', {
      roleName: 'sfw-parallel-state-api-role',
      assumedBy: new ServicePrincipal('apigateway.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('AWSStepFunctionsFullAccess')
      ]
    });

    // API Gateway
    const apiGatewayLogGroup = new LogGroup(this, 'sfw-parallel-state-rest-api-log-group', {
      logGroupName: '/sfw/sfw-parallel-state/api-gateway-access',
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const api = new RestApi(this, 'sfw-parallel-state-rest-api', {
      restApiName: 'sfw-parallel-state',
      description: 'Processing data in parallel',
      policy: new PolicyDocument({
        statements: [
          new PolicyStatement({
            effect: Effect.ALLOW,
            principals: [new AnyPrincipal()],
            actions: ['execute-api:Invoke'],
            resources: ['execute-api:/*/*/*']
          })
        ]
      }),
      deployOptions: {
        stageName: 'prod'
      }
    });

    // Add /execution resource with POST method (mock integration as per original template)
    const executionResource = api.root.addResource('execution');
    executionResource.addMethod('POST', new MockIntegration({
      integrationResponses: [{
        statusCode: '200',
        responseTemplates: {
          'application/json': '{"message": "Success"}'
        }
      }],
      requestTemplates: {
        'application/json': ''
      }
    }), {
      methodResponses: [{
        statusCode: '200'
      }]
    });

    // Stack Outputs
    new CfnOutput(this, 'ParallelStateAPIOutput', {
      description: 'API Gateway endpoint URL for Prod stage for integration to Step Functions',
      value: api.url,
      exportName: 'ParallelStateAPI'
    });

    new CfnOutput(this, 'ParallelStateSumFunctionOutput', {
      description: 'ARN of the Lambda Function to calculate the sum of the data points',
      value: sumFunction.functionArn,
      exportName: 'ParallelStateSumFunction'
    });

    new CfnOutput(this, 'ParallelStateAvgFunctionOutput', {
      description: 'ARN of the Lambda Function to calculate the Average of the data points',
      value: avgFunction.functionArn,
      exportName: 'ParallelStateAvgFunction'
    });

    new CfnOutput(this, 'ParallelStateMaxMinFunctionOutput', {
      description: 'ARN of the Lambda Function to calculate the Max and Min values',
      value: maxMinFunction.functionArn,
      exportName: 'ParallelStateMaxMinFunction'
    });
  }
}