  import { Construct } from 'constructs';
  import { StackProps } from 'aws-cdk-lib';
  import * as iam from 'aws-cdk-lib/aws-iam';
  
  /**
   * A reusable construct to set the api gateway cloudwatch log role at the account level
   */
  export class StateMachineRoleConstruct extends Construct {
    constructor(scope: Construct, id: string, props?: StackProps) {
        super(scope, id);

        // Create the IAM role for API Gateway to push logs to CloudWatch
        const stateMachineRole = new iam.Role(this, 'StateMachineExecutionRole', {
            roleName: 'StateMachineExecutionRole',
            assumedBy: new iam.ServicePrincipal('states.amazonaws.com'),
            managedPolicies: [
                iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonAPIGatewayPushToCloudWatchLogs'),
                iam.ManagedPolicy.fromAwsManagedPolicyName('AWSXrayWriteOnlyAccess'),
                iam.ManagedPolicy.fromAwsManagedPolicyName('CloudWatchLogsFullAccess'),
            ],
            inlinePolicies: {
                StateMachineRolePolicy: new iam.PolicyDocument({
                    statements: [
                        new iam.PolicyStatement({
                            effect: iam.Effect.ALLOW,
                            actions: [
                                'sns:Publish',
                                'batch:SubmitJob',
                                'batch:DescribeJobs',
                                'batch:TerminateJob',
                                'events:PutTargets',
                                'events:PutRule',
                                'events:DescribeRule',
                                'sqs:SendMessage',
                                'comprehend:DetectSentiment',
                                'dynamodb:PutItem',
                                'lambda:InvokeFunction'
                            ],
                            resources: ['*'],
                        })
                    ]
                })
            }
        });
      }
  }
