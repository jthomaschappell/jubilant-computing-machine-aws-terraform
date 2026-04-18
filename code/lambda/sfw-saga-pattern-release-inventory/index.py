import json
# This function triggers the SNS message to push to customer telling them their order was not able to be filled
def handler(event, context):
    snsmsg = "There was an issue with your purchase request. Please try again later"
    return {
        'status': 'completed',
        'message': 'Inventory successfully released'
    }