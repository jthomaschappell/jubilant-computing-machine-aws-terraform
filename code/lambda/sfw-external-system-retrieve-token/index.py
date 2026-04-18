import boto3
import os

dynamodb = boto3.resource('dynamodb')
table = dynamodb.Table(os.environ.get("RETRIEVE_TOKEN_TABLE_NAME"))
client = boto3.client('stepfunctions')

def handler(event, context):
    response = table.get_item(Key={'ID': event['ID']})
    client.send_task_success(
        taskToken=response['Item']['tasktoken'],
        output=f"{{ \"Payload\":\"Success\",\"ID\":\"{event['ID']}\" }}"
    )  