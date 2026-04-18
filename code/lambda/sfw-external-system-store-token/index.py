import boto3
import os

dynamodb = boto3.resource('dynamodb')
table = dynamodb.Table(os.environ.get("STORE_TOKEN_TABLE_NAME"))

def handler(event, context):
    table.put_item(
    Item = {
        "ID": event['message']['ID'],
        "tasktoken": event['token']
    }
    )