import { Duration, NestedStack, StackProps, RemovalPolicy } from 'aws-cdk-lib';
import { TableV2, Billing, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { LogGroup } from 'aws-cdk-lib/aws-logs';

export class ExternalSystem extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const taskTokenTable = new TableV2(this, 'sfw-external-system-task-token-table', {
        tableName: 'sfw-external-system-task-token',
        billing: Billing.onDemand(),
        partitionKey: {
          name: "ID",
          type: AttributeType.STRING
        },
        removalPolicy: RemovalPolicy.DESTROY
    });

    const storeTokenFunctionLogGroup = new LogGroup(this, 'sfw-external-system-store-token-log-group', {
      logGroupName: '/aws/lambda/sfw-external-system-store-token',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const storeTokenFunction = new Function(this, 'sfw-external-system-store-token-function', {
        functionName: 'sfw-external-system-store-token',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(30),
        memorySize: 128,
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-external-system-store-token'),
        logGroup: storeTokenFunctionLogGroup,
        environment: {
            'STORE_TOKEN_TABLE_NAME': taskTokenTable.tableName
        }
    });

    const retrieveTokenFunctionLogGroup = new LogGroup(this, 'sfw-external-system-retrieve-token-log-group', {
      logGroupName: '/aws/lambda/sfw-external-system-retrieve-token',
      removalPolicy: RemovalPolicy.DESTROY
    });

    const retrieveTokenFunction = new Function(this, 'sfw-external-system-retrieve-token-function', {
        functionName: 'sfw-external-system-retrieve-token',
        runtime: Runtime.PYTHON_3_13,
        timeout: Duration.seconds(30),
        memorySize: 128,
        handler: 'index.handler',
        code: Code.fromAsset('lambda/sfw-external-system-retrieve-token'),
        logGroup: retrieveTokenFunctionLogGroup,
        environment: {
            'RETRIEVE_TOKEN_TABLE_NAME': taskTokenTable.tableName
        }
    });

    const externalSystemStateMachine = new StateMachine(this, 'sfw-external-system-state-machine', {
        stateMachineName: 'sfw-external-system',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-external-system.json')
    });

    // give the state machine permission to write data into the dynamodb table
    taskTokenTable.grantReadWriteData(externalSystemStateMachine);
    taskTokenTable.grantReadWriteData(storeTokenFunction);
    taskTokenTable.grantReadWriteData(retrieveTokenFunction);
    externalSystemStateMachine.grantTaskResponse(retrieveTokenFunction);
    storeTokenFunction.grantInvoke(externalSystemStateMachine);
  }
}