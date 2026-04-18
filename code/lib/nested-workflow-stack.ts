import { Duration, NestedStack, StackProps, RemovalPolicy } from 'aws-cdk-lib';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody, StateMachineType, LogLevel } from 'aws-cdk-lib/aws-stepfunctions';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as iam from 'aws-cdk-lib/aws-iam';

export class NestedWorkflow extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const nestedWorkflowQueue = new Queue(this, 'sfw-nested-workflow-queue', {
      visibilityTimeout: Duration.seconds(30),
      queueName: 'sfw-nested-workflow',
      deadLetterQueue: {
        maxReceiveCount: 1,
        queue: new Queue(this, 'sfw-nested-workflow-dlq', {
          queueName: 'sfw-nested-workflow-dlq'
        })
      }
    });

    const nestedWorkflowTopic = new Topic(this, 'sfw-nested-workflow-topic', {
        topicName: 'sfw-nested-workflow'
    });

    const updateDatabaseFunctionLogGroup = new LogGroup(this, 'sfw-nested-workflow-update-database-log-group', {
      logGroupName: '/aws/lambda/sfw-nested-workflow-update-database',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const updateDatabaseFunction = new Function(this, 'sfw-nested-workflow-update-database', {
        functionName: 'sfw-nested-workflow-update-database',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-nested-workflow-update-database'),
        logGroup: updateDatabaseFunctionLogGroup
    });

    const shipPackageFunctionLogGroup = new LogGroup(this, 'sfw-nested-workflow-ship-package-log-group', {
      logGroupName: '/aws/lambda/sfw-nested-workflow-ship-package',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const shipPackageFunction = new Function(this, 'sfw-nested-workflow-ship-package', {
        functionName: 'sfw-nested-workflow-ship-package',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-nested-workflow-ship-package'),
        logGroup: shipPackageFunctionLogGroup
    });

    // setup event source mapping for lambda function to be invoked based on the messages in the queue
    shipPackageFunction.addEventSource(new SqsEventSource(nestedWorkflowQueue));

    // give lambda function permission to send task response - success or failure to the state machine
    nestedWorkflowQueue.grantConsumeMessages(shipPackageFunction);
    nestedWorkflowQueue.grantPurge(shipPackageFunction);

    const childStateMachineLogGroup = new LogGroup(this, 'sfw-nested-workflow-child-log-group', {
        logGroupName: '/sfw/sfw-nested-workflow-child',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const childStateMachine = new StateMachine(this, 'sfw-nested-workflow-child', {
        stateMachineName: 'sfw-nested-workflow-child',
        stateMachineType: StateMachineType.EXPRESS,
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-nested-workflow-child.json'),
        definitionSubstitutions: {
            'NestedWorkflowUpdateDatabaseLambdaFunction': updateDatabaseFunction.functionArn
        },
        logs: {
            destination: childStateMachineLogGroup,
            level: LogLevel.ALL
        },
        tracingEnabled: true
    });

    updateDatabaseFunction.grantInvoke(childStateMachine);

    // define the execution role for the parent state machine
    const parentStateMachineRole = new iam.Role(this, 'sfw-nested-workflow-parent-role', {
        roleName: 'sfw-nested-workflow-parent-role',
        assumedBy: new iam.ServicePrincipal('states.amazonaws.com'),
        description: 'Role for the nested workflow parent state machine',
        inlinePolicies: {
            EventBridgeAccessPolicy: new iam.PolicyDocument({
                statements: [new iam.PolicyStatement({
                    effect: iam.Effect.ALLOW,
                    actions: ['events:PutTargets', 'events:PutRule', 'events:DescribeRule'],
                    resources: ['arn:aws:events:' + this.region + ':' + this.account + ':rule/StepFunctionsGetEventsForStepFunctionsExecutionRule']
                })]
            })
        }
    });

    const parentStateMachine = new StateMachine(this, 'sfw-nested-workflow-parent', {
        stateMachineName: 'sfw-nested-workflow-parent',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-nested-workflow-parent.json'),
        definitionSubstitutions: {
            'sendtoSNSArn': nestedWorkflowTopic.topicArn,
            'sqsQueueUrl': nestedWorkflowQueue.queueUrl,
            'NestedWorkflowUpdateDatabaseLambdaFunction': updateDatabaseFunction.functionArn
        },
        role: parentStateMachineRole
    });

    nestedWorkflowTopic.grantPublish(parentStateMachine);
    nestedWorkflowQueue.grantSendMessages(parentStateMachine);
    updateDatabaseFunction.grantInvoke(parentStateMachine);
    childStateMachine.grantStartExecution(parentStateMachine);

    parentStateMachine.grantTaskResponse(shipPackageFunction);
  }
}