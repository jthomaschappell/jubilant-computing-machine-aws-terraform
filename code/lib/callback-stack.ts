import { Duration, NestedStack, StackProps, RemovalPolicy } from 'aws-cdk-lib';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { LogGroup } from 'aws-cdk-lib/aws-logs';

export class Callback extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const callbackQueue = new Queue(this, 'sfw-callback-queue', {
      visibilityTimeout: Duration.seconds(30),
      queueName: 'sfw-callback',
      deadLetterQueue: {
        maxReceiveCount: 1,
        queue: new Queue(this, 'sfw-callback-dlq', {
          queueName: 'sfw-callback-dlq'
        })
      }
    });

    const callbackTopic = new Topic(this, 'sfw-callback-topic', {
        topicName: 'sfw-callback'
    });

    const callbackLambdaLogGroup = new LogGroup(this, 'sfw-callback-lambda-log-group', {
      logGroupName: '/aws/lambda/sfw-callback',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const callbackLambda = new Function(this, 'sfw-callback-with-task-token-lambda', {
        functionName: 'sfw-callback-with-task-token',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-callback'),
        logGroup: callbackLambdaLogGroup
    });

    // setup event source mapping for lambda function to be invoked based on the messages in the queue
    callbackLambda.addEventSource(new SqsEventSource(callbackQueue));

    const callbackStateMachine = new StateMachine(this, 'sfw-callback-state-machine', {
        stateMachineName: 'sfw-callback',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-callback.json'),
        definitionSubstitutions: {
            'topicArn': callbackTopic.topicArn,
            'sqsQueueUrl': callbackQueue.queueUrl
        }
    });

    // give the state machine permission to publish messages to topic and send messages to queue
    callbackTopic.grantPublish(callbackStateMachine);
    callbackQueue.grantSendMessages(callbackStateMachine);

    // give lambda function permission to send task response - success or failure to the state machine
    callbackStateMachine.grantTaskResponse(callbackLambda);
  }
}