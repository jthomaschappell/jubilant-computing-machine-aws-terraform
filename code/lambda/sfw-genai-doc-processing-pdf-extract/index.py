"""
Purpose
An AWS lambda function that analyzes documents with Amazon Textract.
"""
import json
import base64
import logging
import boto3
import time
from botocore.exceptions import ClientError

# Set up logging.
logger = logging.getLogger(__name__)

# Get the boto3 client.
textract_client = boto3.client('textract')

def start_job(client, s3_bucket_name, object_name):
    print('Bucket Name: '+s3_bucket_name)
    print('Object Name: '+object_name)
    response = None
    response = client.start_document_text_detection(
        DocumentLocation={
            'S3Object': {
                'Bucket': s3_bucket_name,
                'Name': object_name
            }})
    return response["JobId"]

def is_job_complete(client, job_id):
    time.sleep(1)
    response = client.get_document_text_detection(JobId=job_id)
    status = response["JobStatus"]
    # print("Job status: {}".format(status))
    while(status == "IN_PROGRESS"):
        time.sleep(1)
        response = client.get_document_text_detection(JobId=job_id)
        status = response["JobStatus"]
        # print("Job status: {}".format(status))
    return status

def get_job_results(client, job_id):
    pages = []
    time.sleep(1)
    response = client.get_document_text_detection(JobId=job_id)
    pages.append(response)
    print("Resultset page received: {}".format(len(pages)))
    next_token = None
    if 'NextToken' in response:
        next_token = response['NextToken']
    while next_token:
        time.sleep(1)
        response = client.\
            get_document_text_detection(JobId=job_id, NextToken=next_token)
        pages.append(response)
        print("Resultset page received: {}".format(len(pages)))
        next_token = None
        if 'NextToken' in response:
            next_token = response['NextToken']
    return pages

def create_prompt(pdf_content, max_length=500):
    # Truncate content if too long (Haiku has token limits)
    if len(pdf_content) > 8000:  # Conservative estimate for tokens
        pdf_content = pdf_content[:8000] + "... [content truncated]"
    
    return f"""You are a document analysis assistant. Please analyze the following document content and provide a structured response:

        Document Content:
        {pdf_content}

        Please respond with a JSON object containing:
        - summary: Concise summary ({max_length} words max)
        - category: One of [Technical, Business, Legal, Research, Marketing, Financial, Policy, Other]
        - key_topics: Array of 3-5 main topics
        - confidence_score: Your confidence in categorization (1-10)

        Ensure valid JSON format in your response."""

def handler(event, context):
    """
    Lambda handler function
    param: event: The event object for the Lambda function.
    param: context: The context object for the lambda function.
    return: The list of Block objects recognized in the document
    passed in the event object.
    """
    try:
        client = boto3.client('textract')
        print(event)
        print(event['detail']['bucket']['name'])
        print(event['detail']['object']['key'])
        job_id = start_job(client, event['detail']['bucket']['name'], event['detail']['object']['key'])
        print("Started job with id: {}".format(job_id))
        if is_job_complete(client, job_id):
            pdf_response = get_job_results(client, job_id)
        print(pdf_response)
        
        resultString=""
        for result_page in pdf_response:
            for item in result_page["Blocks"]:
                if item["BlockType"] == "LINE":
                    resultString = resultString+item["Text"]

        lambda_response = {
            "statusCode": 200,
            "body": create_prompt(resultString)
        }
        print(lambda_response)
    except ClientError as err:
        error_message = "Couldn't analyze image. " + \
            err.response['Error']['Message']
        lambda_response = {
            'statusCode': 400,
            'body': {
                "Error": err.response['Error']['Code'],
                "ErrorMessage": error_message
            }
        }
        logger.error("Error function %s: %s", context.invoked_function_arn, error_message)
    except ValueError as val_error:
        lambda_response = {
            'statusCode': 400,
            'body': {
                "Error": "ValueError",
                "ErrorMessage": format(val_error)
            }
        }
        logger.error("Error function %s: %s",
            context.invoked_function_arn, format(val_error))
    return lambda_response
