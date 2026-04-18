console.log('Loading function');
const { SFN } = require('@aws-sdk/client-sfn');
var stepfunctions = new SFN({
    // The key apiVersion is no longer supported in v3, and can be removed.
    // @deprecated The client uses the "latest" apiVersion.
    apiVersion: '2016-11-23'
});

exports.handler = async (event, context, callback) => {

    await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 6000) + 1000));


    for (const record of event.Records) {
        const body = JSON.parse(record.body);

        console.log('body', body)
        const taskToken = body.TaskToken;

        const params = {
            output: "\"Callback task completed successfully.\"",
            taskToken: taskToken
        };
        console.log(`Calling Step Functions to complete callback task with params ${JSON.stringify(params)}`);
        try {
            let response = await stepfunctions.sendTaskSuccess(params);
        } catch (error) {
            let response = await stepfunctions.sendTaskFailure({ "taskToken": taskToken, "error": 500, "cause": error });
            return {
                'statusCode': 500,
                'body': {
                    'updated': True
                }
            }
        }
    }
    return {
        'statusCode': 200,
        'body': {
            'updated': True
        }
    }
}