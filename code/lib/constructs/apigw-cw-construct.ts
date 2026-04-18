import { Construct } from 'constructs';
import { StackProps } from 'aws-cdk-lib';
import { Role, ServicePrincipal, ManagedPolicy } from 'aws-cdk-lib/aws-iam';
import * as apigw from 'aws-cdk-lib/aws-apigateway';

/**
 * A reusable construct to set the api gateway cloudwatch log role at the account level
 */
export class ApigwCwConstruct extends Construct {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id);

    // Create the IAM role for API Gateway to push logs to CloudWatch
    const cloudWatchRole = new Role(this, 'ApiGatewayCloudWatchLogsRole', {
      assumedBy: new ServicePrincipal('apigateway.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonAPIGatewayPushToCloudWatchLogs'),
      ],
    });

    // Configure the API Gateway account settings (singleton resource)
    new apigw.CfnAccount(this, 'ApiGatewayAccountSettings', {
      cloudWatchRoleArn: cloudWatchRole.roleArn,
    });
  }
}
