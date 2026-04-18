import os
import boto3
import json

# Initialize AWS clients
sqs = boto3.client('sqs')
sfn = boto3.client('stepfunctions')

def handler(event, context):
    # Get the SQS queue URL
    # queue_url = sqs.get_queue_url(QueueName=queueName)['QueueUrl']
    queue_url = os.environ.get("PROGRAMMATIC_REDRIVE_QUEUE_URL")
    print(f"Queue URL: {queue_url}")

    # Receive messages from the SQS queue
    response = sqs.receive_message(QueueUrl=queue_url, MaxNumberOfMessages=1, WaitTimeSeconds=10)

    # If there are messages, process them
    if 'Messages' in response:
        for message in response['Messages']:
            # Get the message body
            message_body = json.loads(message['Body'])

            # Get the Step Functions execution ARN from the event
            execution_arn = message_body['detail']['executionArn']

            try:
                # Redrive the failed execution
                response = sfn.redrive_execution(executionArn=execution_arn)

                print(f"Redriven execution: {response['redriveDate']}")
                
            except sfn.exceptions.ExecutionDoesNotExist:
                print(f"Execution {execution_arn} does not exist.")
            except sfn.exceptions.ExecutionNotRedrivable:
                print(f"Execution {execution_arn} is not redrivable.")
            except sfn.exceptions.InvalidArn:
                print(f"Invalid ARN: {execution_arn}")
            except Exception as e:
                print(f"Error redriving execution: {e}")

            # Delete the processed message from the queue
            sqs.delete_message(QueueUrl=queue_url, ReceiptHandle=message['ReceiptHandle'])

            return {
                'statusCode': 200,
                'RedrivenExecution': message_body['detail']['executionArn'],
                'RedrivenStateMachine': message_body['detail']['stateMachineArn']
            }

    return {
        'statusCode': 200,
        'body': 'No SQS Messages Found'  
    }
