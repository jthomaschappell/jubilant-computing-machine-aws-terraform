console.log('Loading function');
const { SFN } = require('@aws-sdk/client-sfn');
var stepfunctions = new SFN();

exports.handler = async(event, context, callback) => {
    for (const record of event.Records) {
        const messageBody = JSON.parse(record.body);
        const taskToken = messageBody.TaskToken;

        const params = {
            output: "\"Callback task completed successfully.\"",
            taskToken: taskToken
        };

        /**
         * uncomment the lines below and redeploy the Lambda function
         */
        // console.log(`Calling Step Functions to complete callback task with params ${JSON.stringify(params)}`);
        // let response = await stepfunctions.sendTaskSuccess(params);
    }
};