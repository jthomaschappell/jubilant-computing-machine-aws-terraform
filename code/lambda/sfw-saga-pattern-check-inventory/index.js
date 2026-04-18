exports.handler = async (event, context) => {
    // get item id and payment type from the input
    const itemId = event.itemId;
    const paymentType = event.paymentType;
    // check if item should not be in stock, i.e. id is outOfStock
    if(itemId === "outOfStock") {
        throw new Error("item not in stock");
    }
    return {
        "itemId": itemId,
        "paymentType": paymentType,
        "item": {
            "inStock": true,
            "quantity": getRandomInt(100),
            "listPrice": getRandomInt(20)
        }
    }
};

function getRandomInt(max) {
    return Math.floor(Math.random() * (max + 1));
}