import { Duration, NestedStack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { StateMachine, DefinitionBody, CfnStateMachineVersion, CfnStateMachineAlias } from 'aws-cdk-lib/aws-stepfunctions';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Alarm, Metric, TreatMissingData, ComparisonOperator } from 'aws-cdk-lib/aws-cloudwatch';

export class VersionAliasCICD extends NestedStack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // define the execution role for the parent state machine
    const versionAliasCICDStateMachineRole = new Role(this, 'sfw-version-alias-cicd-state-machine-role', {
        roleName: 'sfw-version-alias-cicd-state-machine-role',
        assumedBy: new ServicePrincipal('states.amazonaws.com'),
        description: 'Role for the state machine',
    });

    const versionAliasStateCICDStateMachine = new StateMachine(this, 'sfw-version-alias-cicd-state-machine', {
        stateMachineName: 'sfw-version-alias-cicd',
        definitionBody: DefinitionBody.fromFile('state-machines/sfw-version-alias-cicd-update.json'),
        role: versionAliasCICDStateMachineRole
    });

    // Version that always points to the latest revision by using `stateMachineRevisionId`
    const versionAliasCICDVersion = new CfnStateMachineVersion(this, 'Version', {
        stateMachineArn: versionAliasStateCICDStateMachine.stateMachineArn,
        stateMachineRevisionId: versionAliasStateCICDStateMachine.stateMachineRevisionId,
    });

    // Define the cloud watch alarm
    const versionAliasCICDAlarm = new Alarm(this, 'sfw-version-alias-cicd-alarm', {
        alarmName: 'sfw-version-alias-cicd-alarm',
        metric: new Metric({
            metricName: 'ThrottledEvents',
            namespace: 'AWS/States',
            dimensionsMap: {
                StateMachineArn: versionAliasStateCICDStateMachine.stateMachineArn,
            },
            statistic: 'Sum',
            period: Duration.seconds(300),
        }),
        threshold: 100,
        evaluationPeriods: 1,
        treatMissingData: TreatMissingData.NOT_BREACHING,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD
    });

    // Alias that gradually shifts 25% of traffic to the new version every minute
    const versionAliasCICDAlias = new CfnStateMachineAlias(this, 'Alias', {
        name: 'prod',
        deploymentPreference: {
          type: 'LINEAR',
          interval: 1,
          percentage: 25,
          stateMachineVersionArn: versionAliasCICDVersion.attrArn,
          alarms: [versionAliasCICDAlarm.alarmName]
        }
    });
  }
}