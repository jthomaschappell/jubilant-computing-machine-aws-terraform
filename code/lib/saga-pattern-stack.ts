import { Duration, NestedStack, StackProps, RemovalPolicy } from 'aws-cdk-lib';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { LogGroup } from 'aws-cdk-lib/aws-logs';

export class SagaPattern extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const sagaPatternFailureTopic = new Topic(this, 'sfw-saga-pattern-failure-topic', {
        topicName: 'sfw-saga-pattern-failure'
    });

    const sagaPatternConfirmationTopic = new Topic(this, 'sfw-saga-pattern-confirmation-topic', {
        topicName: 'sfw-saga-pattern-confirmation'
    });

    const checkInventoryLogGroup = new LogGroup(this, 'sfw-saga-pattern-check-inventory-log-group', {
        logGroupName: '/aws/lambda/sfw-saga-pattern-check-inventory',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const checkInventory = new Function(this, 'sfw-saga-pattern-check-inventory-function', {
        functionName: 'sfw-saga-pattern-check-inventory',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: checkInventoryLogGroup,
        code: Code.fromAsset('lambda/sfw-saga-pattern-check-inventory')
    });

    const confirmInventoryLogGroup = new LogGroup(this, 'sfw-saga-pattern-confirm-inventory-log-group', {
        logGroupName: '/aws/lambda/sfw-saga-pattern-confirm-inventory',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const confirmInventory = new Function(this, 'sfw-saga-pattern-confirm-inventory-function', {
        functionName: 'sfw-saga-pattern-confirm-inventory',
        runtime: Runtime.NODEJS_22_X,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: confirmInventoryLogGroup,
        code: Code.fromAsset('lambda/sfw-saga-pattern-confirm-inventory')
    });

    const processPaymentLogGroup = new LogGroup(this, 'sfw-saga-pattern-process-payment-log-group', {
        logGroupName: '/aws/lambda/sfw-saga-pattern-process-payment',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const processPayment = new Function(this, 'sfw-saga-pattern-process-payment-function', {
        functionName: 'sfw-saga-pattern-process-payment',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: processPaymentLogGroup,
        code: Code.fromAsset('lambda/sfw-saga-pattern-process-payment')
    });

    const refundPaymentLogGroup = new LogGroup(this, 'sfw-saga-pattern-refund-payment-log-group', {
        logGroupName: '/aws/lambda/sfw-saga-pattern-refund-payment',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const refundPayment = new Function(this, 'sfw-saga-pattern-refund-payment-function', {
        functionName: 'sfw-saga-pattern-refund-payment',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: refundPaymentLogGroup,
        code: Code.fromAsset('lambda/sfw-saga-pattern-refund-payment')
    });

    const releaseInventoryLogGroup = new LogGroup(this, 'sfw-saga-pattern-release-inventory-log-group', {
        logGroupName: '/aws/lambda/sfw-saga-pattern-release-inventory',
        removalPolicy: RemovalPolicy.DESTROY
    });

    const releaseInventory = new Function(this, 'sfw-saga-pattern-release-inventory-function', {
        functionName: 'sfw-saga-pattern-release-inventory',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(25),
        handler: 'index.handler',
        logGroup: releaseInventoryLogGroup,
        code: Code.fromAsset('lambda/sfw-saga-pattern-release-inventory')
    });

    const sagaPatternStateMachine = new StateMachine(this, 'sfw-saga-pattern-state-machine', {
        stateMachineName: 'sfw-saga-pattern',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-saga-pattern.json'),
        definitionSubstitutions: {
            'SagaPatternConfirmationTopic': sagaPatternConfirmationTopic.topicArn,
            'SagaPatternCheckInventoryFunction.Arn': checkInventory.functionArn,
            'SagaPatternProcessPaymentFunction.Arn': processPayment.functionArn,
            'SagaPatternConfirmInventoryFunction.Arn': confirmInventory.functionArn,
        }
    });

    // give the state machine permission to publish messages to topics
    sagaPatternConfirmationTopic.grantPublish(sagaPatternStateMachine);
    sagaPatternFailureTopic.grantPublish(sagaPatternStateMachine);

    // give state machine permission to invoke functions
    checkInventory.grantInvoke(sagaPatternStateMachine);
    processPayment.grantInvoke(sagaPatternStateMachine);
    confirmInventory.grantInvoke(sagaPatternStateMachine);
    refundPayment.grantInvoke(sagaPatternStateMachine);
    releaseInventory.grantInvoke(sagaPatternStateMachine);
  }
}