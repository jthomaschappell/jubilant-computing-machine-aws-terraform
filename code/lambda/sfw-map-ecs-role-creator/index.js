const { IAMClient, CreateServiceLinkedRoleCommand, GetRoleCommand } = require('@aws-sdk/client-iam');
const { URL } = require('url');
const https = require('https');

/**
 * Sleep utility function
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>}
 */
const sleep = (ms) => {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

/**
 * Send response to CloudFormation
 * @param {Object} event - CloudFormation custom resource event
 * @param {Object} context - Lambda context
 * @param {string} responseStatus - SUCCESS or FAILED
 * @param {Object} responseData - Response data object
 * @param {string} physicalResourceId - Physical resource ID
 * @param {boolean} noEcho - Whether to mask the response data
 * @returns {Promise<void>}
 */
const sendResponse = async (
  event,
  context,
  responseStatus,
  responseData = {},
  physicalResourceId,
  noEcho = false
) => {
  try {
    const responseBody = {
      Status: responseStatus,
      Reason: `See the details in CloudWatch Log Stream: ${context.logStreamName}`,
      PhysicalResourceId: physicalResourceId || context.logStreamName,
      StackId: event.StackId,
      RequestId: event.RequestId,
      LogicalResourceId: event.LogicalResourceId,
      NoEcho: noEcho,
      Data: responseData,
    };

    console.log('Response body:', JSON.stringify(responseBody, null, 2));

    const parsedUrl = new URL(event.ResponseURL);
    const requestOptions = {
      hostname: parsedUrl.hostname,
      port: 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'PUT',
      headers: {
        'content-type': '',
        'content-length': JSON.stringify(responseBody).length,
      },
    };

    console.log('Request options:', JSON.stringify(requestOptions, null, 2));

    return new Promise((resolve, reject) => {
      const request = https.request(requestOptions, (response) => {
        console.log('Status code:', response.statusCode);
        response.on('data', () => {});
        response.on('end', () => {
          console.log('Status code:', response.statusCode);
          console.log('Status message:', response.statusMessage);
          resolve();
        });
      });

      request.on('error', (error) => {
        console.error('Request error:', error);
        reject(error);
      });

      request.write(JSON.stringify(responseBody));
      request.end();
    });
  } catch (error) {
    console.error('Error in sendResponse:', error);
    throw error;
  }
};

/**
 * Lambda handler function
 * @param {Object} event - CloudFormation custom resource event
 * @param {Object} context - Lambda context
 * @returns {Promise<void>}
 */
exports.handler = async (event, context) => {
  console.log('Event:', JSON.stringify(event, null, 2));
  console.log('Context:', JSON.stringify(context, null, 2));

  const iamClient = new IAMClient({});
  let responseStatus = 'SUCCESS';
  let responseData = {};

  try {
    // Handle DELETE requests
    if (event.RequestType === 'Delete') {
      console.log('Delete request - no action needed for service-linked role');
      await sendResponse(event, context, responseStatus, responseData);
      return;
    }

    // Handle CREATE and UPDATE requests
    const serviceName = 'ecs.amazonaws.com';
    const roleName = 'AWSServiceRoleForECS';

    try {
      // First, check if the role already exists
      const getRoleCommand = new GetRoleCommand({
        RoleName: roleName,
      });
      
      const existingRole = await iamClient.send(getRoleCommand);
      console.log('Service-linked role already exists:', existingRole.Role?.Arn);
      responseData = {
        RoleArn: existingRole.Role?.Arn,
        Message: 'Service-linked role already exists',
      };
    } catch (getRoleError) {
      if (getRoleError.name === 'NoSuchEntityException') {
        // Role doesn't exist, create it
        console.log('Service-linked role does not exist, creating...');
        
        const createRoleParams = {
          AWSServiceName: serviceName,
          Description: 'ECS Service Linked Role created by CDK custom resource',
        };

        try {
          const createCommand = new CreateServiceLinkedRoleCommand(createRoleParams);
          const createResult = await iamClient.send(createCommand);
          console.log('Service-linked role created successfully:', createResult.Role?.Arn);
          
          responseData = {
            RoleArn: createResult.Role?.Arn,
            Message: 'Service-linked role created successfully',
          };
        } catch (createError) {
          if (createError.name === 'InvalidInputException' && 
              createError.message?.includes('already exists')) {
            // Role was created by another process in the meantime
            console.log('Service-linked role was created by another process');
            responseData = {
              Message: 'Service-linked role already exists (created by another process)',
            };
          } else {
            throw createError;
          }
        }
      } else {
        throw getRoleError;
      }
    }

    // Wait a bit for the role to be fully available
    await sleep(5000);

  } catch (error) {
    console.error('Error in custom resource handler:', error);
    responseStatus = 'FAILED';
    responseData = {
      Error: error.message || 'Unknown error occurred',
      ErrorType: error.name || 'UnknownError',
    };
  }

  try {
    await sendResponse(event, context, responseStatus, responseData);
  } catch (sendError) {
    console.error('Failed to send response:', sendError);
    // Don't throw here as it would cause the Lambda to fail
  }
};
