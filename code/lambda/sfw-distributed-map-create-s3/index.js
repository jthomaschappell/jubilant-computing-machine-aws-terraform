/*! Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
*  SPDX-License-Identifier: MIT-0
*/

// Lambda function used as CloudFormation custom resource to create an S3 batch job.
const { S3Client, ListObjectsCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const { S3ControlClient, CreateJobCommand } = require("@aws-sdk/client-s3-control");

// Initialize clients
const s3Client = new S3Client({ region: process.env.AWS_REGION });
const s3ControlClient = new S3ControlClient({ region: process.env.AWS_REGION });

/**
 * Send response back to CloudFormation
 */
async function sendResponse(event, context, responseStatus, responseData = {}, physicalResourceId = null) {
    const responseBody = {
        Status: responseStatus,
        Reason: `See CloudWatch Log Stream: ${context.logStreamName}`,
        PhysicalResourceId: physicalResourceId || context.logStreamName,
        StackId: event.StackId,
        RequestId: event.RequestId,
        LogicalResourceId: event.LogicalResourceId,
        NoEcho: false,
        Data: responseData,
    };

    console.log("Sending response to CloudFormation:", JSON.stringify(responseBody, null, 2));

    const https = require("https");
    const { URL } = require("url");

    try {
        const parsedUrl = new URL(event.ResponseURL);
        const requestOptions = {
            hostname: parsedUrl.hostname,
            port: 443,
            path: parsedUrl.pathname + parsedUrl.search,
            method: "PUT",
            headers: {
                "content-type": "",
                "content-length": JSON.stringify(responseBody).length,
            },
        };

        return new Promise((resolve, reject) => {
            const request = https.request(requestOptions, (response) => {
                console.log(`Response status: ${response.statusCode}`);
                response.on("data", () => {});
                response.on("end", () => {
                    console.log("Successfully sent response to CloudFormation");
                    resolve("Success");
                });
            });

            request.on("error", (error) => {
                console.error("Error sending response to CloudFormation:", error);
                reject(error);
            });

            request.write(JSON.stringify(responseBody));
            request.end();
        });
    } catch (error) {
        console.error("Error in sendResponse:", error);
        throw error;
    }
}

/**
 * Validate required environment variables
 */
function validateEnvironment() {
    const required = ['BUCKET_NAME', 'MANIFEST_BUCKET', 'ROLE_ARN', 'ACCOUNT_ID'];
    const missing = required.filter(key => !process.env[key]);
    
    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }
}

/**
 * Clean up S3 bucket contents
 */
async function cleanupBucket() {
    console.log(`Cleaning up bucket: ${process.env.BUCKET_NAME}`);
    
    try {
        const listParams = {
            Bucket: process.env.BUCKET_NAME
        };
        
        const s3Contents = await s3Client.send(new ListObjectsCommand(listParams));
        
        if (s3Contents.Contents && s3Contents.Contents.length > 0) {
            console.log(`Found ${s3Contents.Contents.length} objects to delete`);
            
            for (const object of s3Contents.Contents) {
                const deleteParams = {
                    Bucket: process.env.BUCKET_NAME,
                    Key: object.Key
                };
                
                await s3Client.send(new DeleteObjectCommand(deleteParams));
                console.log(`Deleted object: ${object.Key}`);
            }
        } else {
            console.log("No objects found in bucket");
        }
    } catch (error) {
        console.error("Error during bucket cleanup:", error);
        // Don't throw error for cleanup failures during delete
    }
}

/**
 * Create S3 batch job
 */
async function createBatchJob() {
    console.log("Creating S3 batch job...");
    
    const jobParams = {
        AccountId: process.env.ACCOUNT_ID,
        Operation: {
            S3PutObjectCopy: {
                TargetResource: `arn:aws:s3:::${process.env.BUCKET_NAME}`,
                CannedAccessControlList: "private",
            }
        },
        Manifest: {
            Spec: {
                Format: "S3BatchOperations_CSV_20180820",
                Fields: ["Bucket", "Key"]
            },
            Location: {
                ObjectArn: `arn:aws:s3:::${process.env.MANIFEST_BUCKET}/9e0368c0-8c49-4bec-a210-8480b51a34ac/resources/noaa-gsod-pds-inventory.csv`,
                ETag: "9922a0f6838b310544951c7a535df7fd",
            }
        },
        ClientRequestToken: `${process.env.AWS_LAMBDA_FUNCTION_NAME}-${Date.now()}`,
        ConfirmationRequired: false,
        Description: `Copying NOAA data to ${process.env.BUCKET_NAME}`,
        Priority: 1,
        Report: {
            Enabled: false,
        },
        RoleArn: process.env.ROLE_ARN, // This should be the full ARN
    };

    console.log("Batch job parameters:", JSON.stringify(jobParams, null, 2));
    
    const command = new CreateJobCommand(jobParams);
    const result = await s3ControlClient.send(command);
    
    console.log("Batch job created successfully:", JSON.stringify(result, null, 2));
    
    return {
        JobId: result.JobId,
        JobArn: result.JobArn || `arn:aws:s3control:${process.env.AWS_REGION}:${process.env.ACCOUNT_ID}:job/${result.JobId}`
    };
}

/**
 * Main Lambda handler
 */
exports.handler = async (event, context) => {
    console.log("Received event:", JSON.stringify(event, null, 2));
    console.log("Context:", JSON.stringify(context, null, 2));
    
    let responseStatus = "FAILED";
    let responseData = {};
    let physicalResourceId = context.logStreamName;

    try {
        // Validate environment variables
        validateEnvironment();
        
        const requestType = event.RequestType;
        console.log(`Processing ${requestType} request`);

        if (requestType === "Delete") {
            console.log("Handling DELETE request");
            await cleanupBucket();
            responseStatus = "SUCCESS";
            responseData = { Message: "Bucket cleanup completed" };
            
        } else if (requestType === "Create" || requestType === "Update") {
            console.log(`Handling ${requestType} request`);
            
            const jobResult = await createBatchJob();
            
            responseStatus = "SUCCESS";
            responseData = {
                Message: "S3 batch job created successfully",
                JobId: jobResult.JobId,
                JobArn: jobResult.JobArn
            };
            physicalResourceId = jobResult.JobId;
            
        } else {
            throw new Error(`Unknown request type: ${requestType}`);
        }

    } catch (error) {
        console.error("Error in handler:", error);
        responseStatus = "FAILED";
        responseData = {
            Error: error.message,
            Stack: error.stack
        };
    }

    try {
        await sendResponse(event, context, responseStatus, responseData, physicalResourceId);
        console.log("Handler completed successfully");
    } catch (responseError) {
        console.error("Failed to send response to CloudFormation:", responseError);
        // This is critical - if we can't send response, CloudFormation will timeout
        throw responseError;
    }
};
