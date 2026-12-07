/** A small OpenAPI 3.1 document used as the default example. */
export const SAMPLE_SPEC = `openapi: 3.1.0
info:
  title: Orders API
  version: 1.2.0
paths:
  /orders/{orderId}:
    parameters:
      - name: orderId
        in: path
        required: true
        schema: { type: string, format: uuid }
    get:
      operationId: getOrder
      summary: Fetch one order
      parameters:
        - name: expand
          in: query
          schema: { type: array, items: { type: string, enum: [items, customer] } }
      responses:
        "200":
          description: The order
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Order" }
        "404": { description: Not found }
  /orders:
    post:
      operationId: createOrder
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: "#/components/schemas/NewOrder" }
      responses:
        "201":
          description: Created
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Order" }
components:
  schemas:
    Status:
      type: string
      enum: [pending, paid, shipped, cancelled]
    LineItem:
      type: object
      required: [sku, qty]
      properties:
        sku: { type: string }
        qty: { type: integer, minimum: 1 }
        price: { type: number, description: Unit price in rupees }
    NewOrder:
      type: object
      required: [items]
      properties:
        items: { type: array, items: { $ref: "#/components/schemas/LineItem" } }
        note: { type: [string, "null"] }
    Order:
      allOf:
        - $ref: "#/components/schemas/NewOrder"
        - type: object
          required: [id, status]
          properties:
            id: { type: string, format: uuid, readOnly: true }
            status: { $ref: "#/components/schemas/Status" }
            payment:
              oneOf:
                - { type: object, properties: { method: { const: upi }, vpa: { type: string } } }
                - { type: object, properties: { method: { const: card }, last4: { type: string } } }
`;
