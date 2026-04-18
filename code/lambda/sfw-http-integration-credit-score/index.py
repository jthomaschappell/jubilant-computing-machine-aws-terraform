import json
import random

def handler(event, context):
    """
    Lambda function to generate a random credit score
    """
    credit_score = random.randint(600, 850)

    return {
        "statusCode": 200,
        "body": json.dumps({
            'credit_score': str(credit_score)
        }),
        "headers": {
            "Content-Type": "application/json"
        }
    }
