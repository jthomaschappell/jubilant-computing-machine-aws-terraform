import { NestedStack, RemovalPolicy, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { TableV2, Billing, AttributeType } from 'aws-cdk-lib/aws-dynamodb';

export class ProcessArrays extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const processArraysTable = new TableV2(this, 'sfw-process-arrays-table', {
        tableName: 'sfw-process-arrays',
        billing: Billing.onDemand(),
        partitionKey: {
          name: "id",
          type: AttributeType.STRING
        },
        removalPolicy: RemovalPolicy.DESTROY
    });

    const processArraysStateMachine = new StateMachine(this, 'sfw-process-arrays-state-machine', {
        stateMachineName: 'sfw-process-arrays',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-process-arrays.json'),
        definitionSubstitutions: {
            'TableName': processArraysTable.tableName
        }
    });

    // give the state machine permission to write data into the dynamodb table
    processArraysTable.grantReadWriteData(processArraysStateMachine);
  }
}