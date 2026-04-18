import { NestedStack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody } from 'aws-cdk-lib/aws-stepfunctions';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';

export class VersionAlias extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // define the execution role for the parent state machine
    const versionAliasStateMachineRole = new Role(this, 'sfw-version-alias-role', {
        roleName: 'sfw-version-alias-role',
        assumedBy: new ServicePrincipal('states.amazonaws.com'),
        description: 'Role for the state machine',
    });

    const versionAliasStateMachine = new StateMachine(this, 'sfw-version-alias-state-machine', {
        stateMachineName: 'sfw-version-alias',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-version-alias.json'),
        role: versionAliasStateMachineRole
    });

  }
}