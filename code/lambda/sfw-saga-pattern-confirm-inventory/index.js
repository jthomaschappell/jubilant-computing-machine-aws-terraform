exports.handler = async (event, context) => {
    // get item id from the input
    const itemId = event.itemId;
    // check if item should not be in stock anymore after processing the payment
    if(itemId === "itemGoneAfterPayment") {
        throw new Error("item not available anymore");
    }
    return {
        "message": "Order confirmed",
    }
};

function getRandomInt(max) {
    return Math.floor(Math.random() * (max + 1));
}