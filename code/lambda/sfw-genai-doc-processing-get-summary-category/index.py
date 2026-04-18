import json
import logging

# Configure logging
logger = logging.getLogger()
logger.setLevel(logging.INFO)

def handler(event, context):
    """
    AWS Lambda handler function to extract JSON values from Bedrock responses
    
    Args:
        event: Lambda event containing the response data
        context: Lambda context object
    
    Returns:
        dict: Extracted values or error response
    """

    try:
        # Extract the response data from the event
        # Handle different event structures
        if isinstance(event, dict):
            response_data = event
        else:
            response_data = json.loads(event) if isinstance(event, str) else event
        
        # Extract JSON values using the core logic
        extracted_values = extract_json_values(response_data)
        
        if extracted_values:
            logger.info("Successfully extracted JSON values")
            return {
                'statusCode': 200,
                'body': json.dumps({
                    'parsed_data': extracted_values
                }),
                'headers': {
                    'Content-Type': 'application/json'
                }
            }
        else:
            logger.warning("Failed to extract JSON values from response")
            return {
                'statusCode': 400,
                'body': json.dumps({
                    'error': 'Unable to extract JSON values from the provided response'
                }),
                'headers': {
                    'Content-Type': 'application/json'
                }
            }
            
    except Exception as e:
        logger.error(f"Error processing request: {str(e)}")
        return {
            'statusCode': 500,
            'body': json.dumps({
                'success': False,
                'error': f'Internal server error: {str(e)}'
            }),
            'headers': {
                'Content-Type': 'application/json'
            }
        }

def extract_json_values(response):
    """
    Extract JSON values from markdown-formatted response
    
    Args:
        response: Dictionary containing the response data
    
    Returns:
        dict or None: Extracted values or None if extraction fails
    """
    model_response = response.get("model_response", "")
    
    # Extract JSON from markdown
    start_marker = "```json\n"
    end_marker = "\n```"
    
    start_idx = model_response.find(start_marker)
    if start_idx != -1:
        start_idx += len(start_marker)
        end_idx = model_response.find(end_marker, start_idx)
        if end_idx != -1:
            json_str = model_response[start_idx:end_idx]
            try:
                extracted_values = json.loads(json_str)
                return extracted_values
            except json.JSONDecodeError as e:
                logger.error(f"JSON parsing error: {e}")
                return None
    return None
