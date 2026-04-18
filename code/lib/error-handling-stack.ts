import { Duration, NestedStack, StackProps, RemovalPolicy } from 'aws-cdk-lib';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal, ManagedPolicy, Effect } from 'aws-cdk-lib/aws-iam';

export class ErrorHandling extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const customErrorLogGroup = new LogGroup(this, 'sfw-error-handling-custom-error-log-group', {
      logGroupName: '/aws/lambda/sfw-error-handling-custom-error',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const customError = new Function(this, 'sfw-error-handling-custom-error-function', {
      functionName: 'sfw-error-handling-custom-error',
      runtime: Runtime.NODEJS_22_X,
      timeout: Duration.seconds(25),
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-error-handling-custom-error'),
      logGroup: customErrorLogGroup
    });

    const sleep10LogGroup = new LogGroup(this, 'sfw-error-handling-sleep-10-log-group', {
      logGroupName: '/aws/lambda/sfw-error-handling-sleep-10',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const sleep10 = new Function(this, 'sfw-error-handling-sleep-10-function', {
      functionName: 'sfw-error-handling-sleep-10',
      runtime: Runtime.NODEJS_22_X,
      timeout: Duration.seconds(25),
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-error-handling-sleep-10'),
      logGroup: sleep10LogGroup
    });

    const errorHandlingWithCatchSM = new StateMachine(this, 'sfw-error-handling-with-catch-state-machine', {
      stateMachineName: 'sfw-error-handling-with-catch',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-error-handling-with-catch.json')
    });

    const errorHandlingWithRetrySM = new StateMachine(this, 'sfw-error-handling-with-retry-state-machine', {
      stateMachineName: 'sfw-error-handling-with-retry',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-error-handling-with-retry.json')
    });
    
    // give state machine permission to invoke functions
    customError.grantInvoke(errorHandlingWithCatchSM.role);
    customError.grantInvoke(errorHandlingWithRetrySM.role);
    sleep10.grantInvoke(errorHandlingWithCatchSM.role);
    sleep10.grantInvoke(errorHandlingWithRetrySM.role);

    // Redrive resources
    // SQS Queues
    const redriveQueue = new Queue(this, 'sfw-redrive-queue', {
      queueName: 'sfw-redrive',
    });

    const programmaticRedriveQueue = new Queue(this, 'sfw-programmatic-redrive-queue', {
      queueName: 'sfw-programmatic-redrive',
    });

    // SNS Topic
    const programmaticRedriveTopic = new Topic(this, 'sfw-programmatic-redrive-topic', {
      topicName: 'sfw-programmatic-redrive',
    });

    // Lambda Role
    const programmaticRedriveLambdaRole = new Role(this, 'sfw-programmatic-redrive-lambda-role', {
      roleName: 'sfw-programmatic-redrive-lambda-role',
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
      ],
      inlinePolicies: {
        CloudWatchLogsPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['logs:*'],
              resources: [`arn:${this.partition}:logs:*:*:*`],
            }),
          ],
        }),
        StepFunctionsPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['states:RedriveExecution'],
              resources: ['*'],
            }),
          ],
        }),
        SQSPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              effect: Effect.ALLOW,
              actions: ['sqs:*'],
              resources: ['*'],
            }),
          ],
        }),
      },
    });

    const programmaticRedriveFunctionLogGroup = new LogGroup(this, 'sfw-programmatic-redrive-log-group', {
      logGroupName: '/aws/lambda/sfw-programmatic-redrive',
      removalPolicy: RemovalPolicy.DESTROY
    });

    // Lambda Function
    const programmaticRedriveFunction = new Function(this, 'sfw-programmatic-redrive-function', {
      functionName: 'sfw-programmatic-redrive',
      runtime: Runtime.PYTHON_3_13,
      timeout: Duration.seconds(25),
      handler: 'index.handler',
      code: Code.fromAsset('lambda/sfw-error-handling-programmatic-redrive'),
      role: programmaticRedriveLambdaRole,
      description: 'Lambda function that processes redrivable Step Functions executions',
      logGroup: programmaticRedriveFunctionLogGroup,
      environment: {
          'PROGRAMMATIC_REDRIVE_QUEUE_URL': programmaticRedriveQueue.queueUrl
      }
    });

    // State Machines
    const redriveStateMachine = new StateMachine(this, 'sfw-redrive-state-machine', {
      stateMachineName: 'sfw-redrive',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-error-handling-redrive.json'),
      definitionSubstitutions: {
          'QueueUrl': redriveQueue.queueUrl
      }
    });

    const programmaticRedriveStateMachine = new StateMachine(this, 'sfw-programmatic-redrive-state-machine', {
      stateMachineName: 'sfw-programmatic-redrive',
      definitionBody: DefinitionBody.fromFile('state-machines/sfw-error-handling-programmatic-redrive.json'),
      definitionSubstitutions: {
          'TopicArn': programmaticRedriveTopic.topicArn
      }
    });
  }
}