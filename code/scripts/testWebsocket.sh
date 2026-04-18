STACK=TextSummary
WS_WAIT=60
MSG=$1

function get_cf_output () {
    ENDPOINT=$(aws cloudformation describe-stacks \
            --stack-name $STACK \
            --query "Stacks[].Outputs[?OutputKey=='$1'].OutputValue" \
            --output text) 
    echo $ENDPOINT
}

REST_ENDPOINT=$(get_cf_output "RestApiEndpoint")/workflows
echo "Connecting to REST API ($REST_ENDPOINT) to start Step Functions Execution..."
REST_MSG=$(jq -r -n --arg v "$MSG" '{"text": $v}')
SFN_EXE_ARN=$(curl -X POST -d "$REST_MSG" $REST_ENDPOINT --header "Content-Type:application/json" -s | jq -r .workflow.executionArn)

WS_ENDPOINT=$(get_cf_output "WebsocketEndpoint")
WS_MESSAGE=$(jq -n --arg v $SFN_EXE_ARN '{"action": "OpenConnection", "executionArn": $v}')
echo "Connecting to Websocket API for response (Execution ARN: $SFN_EXE_ARN) ..."
wscat -c $WS_ENDPOINT -w $WS_WAIT -x "$WS_MESSAGE"