#!/bin/bash

# change directory to the root
cd ..

# Configure the IDE
# test -n "$AWS_REGION" && echo AWS_REGION is "$AWS_REGION" || echo AWS_REGION is not set

# echo "export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)" >> ~/.bashrc
# source ~/.bashrc
# echo "export AWS_ACCOUNT_ID=${AWS_ACCOUNT_ID}" | tee -a ~/.bash_profile
# echo "export AWS_REGION=${AWS_REGION}" | tee -a ~/.bash_profile
# aws configure set default.region ${AWS_REGION}
# aws configure get default.region
echo $AWS_ACCOUNTID
echo $AWS_REGION

# Install all the dependencies from the package.json
npm install

# bootstrap CDK
cdk bootstrap aws://${AWS_ACCOUNTID}/${AWS_REGION}

# deploy stack
cdk deploy --require-approval never


