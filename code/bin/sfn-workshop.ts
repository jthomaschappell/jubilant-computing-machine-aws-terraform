#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { SfnWorkshopStack } from '../lib/sfn-workshop-stack';

const app = new cdk.App();
new SfnWorkshopStack(app, 'SfnWorkshopStack', {
    stackName: 'sfn-workshop',
    description: 'Step Functions Workshop Parent Stack'
});
