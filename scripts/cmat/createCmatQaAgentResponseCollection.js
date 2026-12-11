import { setProcessEnvironment } from '../configActions.js';
import { connectToDatabase } from "../../db/connection.js";

const DATABASE_NAME = "team-cmat-db";
const COLLECTION_NAME = "CMAT_QAAgent_Response";

const COLLECTION_VALIDATOR = {
  $jsonSchema: {
    bsonType: "object",

    required: [
      "sessionId",
      "nuid",
      "fileName",
      "extension",
      "isPreQA",
      "preQARefFileName",
      "uploadedAt",
      "updatedAt",
      "status",
      "rawResponse",
    ],

    properties: {
      _id: {
        bsonType: "objectId",
      },

      sessionId: {
        bsonType: "string",
      },
      nuid: {
        bsonType: "string",
        minLength: 1,
      },
      fileName: {
        bsonType: "string",
      },

      extension: {
        bsonType: "string",
        enum: [".docx", ".xlsx", ".pdf"],
      },

      isPreQA: {
        bsonType: "bool",
      },

      preQARefFileName: {
        bsonType: ["string", "null"],
      },

      uploadedAt: {
        bsonType: "date",
      },

      updatedAt: {
        bsonType: "date",
      },

      status: {
      bsonType: "string",
      enum: [
        "pending",
        "processing",
        "completed",
        "error",
      ],
    },

    processingStartedAt: {
      bsonType: ["date", "null"],
    },

    processingCompletedAt: {
      bsonType: ["date", "null"],
    },

    processingError: {
      bsonType: ["string", "null"],
    },

    processedQuestionCount: {
      bsonType: "int",
      minimum: 0,
    },

    failedQuestionCount: {
      bsonType: "int",
      minimum: 0,
    },

    totalQuestionCount: {
      bsonType: "int",
      minimum: 0,
    },

      rawResponse: {
      bsonType: "array",

      items: {
        bsonType: "object",

        required: [
          "questionNumber",
          "question",
          "responses",
          "finalAnswer",
          "userComment",
          "aiRecommendationOriginal",
          "aiRecommendationSuggested",
          "aiReviewRawText",
        ],

        properties: {
          questionNumber: {
            bsonType: "string",
          },

          question: {
            bsonType: "string",
          },

          responses: {
            bsonType: "array",

            items: {
              bsonType: "object",

              required: [
                "label",
                "value",
              ],

              properties: {
                label: {
                  bsonType: "string",
                },

                value: {
                  bsonType: "string",
                },
              },

              additionalProperties: false,
            },
          },

          finalAnswer: {
            bsonType: "string",
          },

          userComment: {
            bsonType: "string",
          },

          aiRecommendationOriginal: {
            bsonType: "string",
          },

          aiRecommendationSuggested: {
            bsonType: "string",
          },

          aiReviewRawText: {
            bsonType: "string",
          },

          reviewStatus: {
            bsonType: "string",
            enum: [
              "pending",
              "processing",
              "completed",
              "error",
            ],
          },

          reviewAttempts: {
            bsonType: "int",
            minimum: 0,
          },

          reviewError: {
            bsonType: ["string", "null"],
          },

          reviewStartedAt: {
            bsonType: ["date", "null"],
          },

          reviewCompletedAt: {
            bsonType: ["date", "null"],
          },
        },

        additionalProperties: false,
      },
    },
    },

    additionalProperties: false,
  },
};

async function getDatabase() {
  const connection = await connectToDatabase(DATABASE_NAME);

  const database =
    connection?.db &&
    typeof connection.db.collection === "function"
      ? connection.db
      : connection;

  if (
    !database ||
    typeof database.collection !== "function"
  ) {
    throw new Error(
      "connectToDatabase() did not return a valid MongoDB database.",
    );
  }

  return {
    connection,
    database,
  };
}

async function collectionExists(database) {
  const collections = await database
    .listCollections(
      {
        name: COLLECTION_NAME,
      },
      {
        nameOnly: true,
      },
    )
    .toArray();

  return collections.length > 0;
}

async function createIndexes(collection) {
  const existingIndexes = await collection
    .listIndexes()
    .toArray();

  const oldIndexExists = existingIndexes.some(
    (index) =>
      index.name === "uq_cmat_qa_session_file",
  );

  if (oldIndexExists) {
    await collection.dropIndex(
      "uq_cmat_qa_session_file",
    );

    console.log(
      "[CMAT QA COLLECTION] Old session/file index removed.",
    );
  }

  /*
   * Prevent duplicate documents for the same:
   * user + upload session + filename.
   */
  await collection.createIndex(
    {
      nuid: 1,
      sessionId: 1,
      fileName: 1,
    },
    {
      name: "uq_cmat_qa_user_session_file",
      unique: true,
    },
  );

  /*
   * Supports loading all files for one upload session.
   */
  await collection.createIndex(
    {
      sessionId: 1,
    },
    {
      name: "ix_cmat_qa_session_id",
    },
  );

  /*
   * Supports filename searches.
   */
  await collection.createIndex(
    {
      fileName: 1,
    },
    {
      name: "ix_cmat_qa_file_name",
    },
  );

  /*
   * Supports loading the signed-in user's most recently
   * updated CMAT files.
   */
  await collection.createIndex(
    {
      nuid: 1,
      updatedAt: -1,
    },
    {
      name: "ix_cmat_qa_nuid_updated",
    },
  );

  /*
   * Supports Pre-QA document searches.
   */
  await collection.createIndex(
    {
      isPreQA: 1,
      updatedAt: -1,
    },
    {
      name: "ix_cmat_qa_preqa_updated",
    },
  );

  /*
   * Supports finding documents linked to a Pre-QA file.
   */
  await collection.createIndex(
    {
      preQARefFileName: 1,
    },
    {
      name: "ix_cmat_qa_preqa_reference",
    },
  );

  /*
   * Supports future scheduler queries such as:
   * status = pending/error, oldest updated job first.
   */
  await collection.createIndex(
    {
      status: 1,
      updatedAt: -1,
    },
    {
      name: "ix_cmat_qa_status_updated",
    },
  );
}

async function initializeCmatQaAgentResponseCollection() {
  let connection = null;

  try {
    /*
     * Uses the portal's existing KPConfig/environment
     * initialization. No separate credentials are needed here.
     */
    await setProcessEnvironment();

    const result = await getDatabase();

    connection = result.connection;
    const database = result.database;

    console.log(
      "[CMAT QA COLLECTION] Environment initialized:",
      {
        envName: process.env.envName || null,
        database: DATABASE_NAME,
        collection: COLLECTION_NAME,
      },
    );

    const exists = await collectionExists(database);

    if (!exists) {
      await database.createCollection(
        COLLECTION_NAME,
        {
          validator: COLLECTION_VALIDATOR,
          validationLevel: "strict",
          validationAction: "error",
        },
      );

      console.log(
        "[CMAT QA COLLECTION] Collection created successfully.",
      );
    } else {
      /*
      * Azure Cosmos DB Mongo API does not support collMod.
      * Keep the existing collection and apply all indexes below.
      *
      * Document shape is also enforced by the orchestration
      * qa_repository.py normalization and validation logic.
      */
      console.log(
        "[CMAT QA COLLECTION] Collection already exists. " +
          "Skipping collMod because it is not supported.",
      );
    }

    const collection = database.collection(
      COLLECTION_NAME,
    );

    await createIndexes(collection);

    const documentCount =
      await collection.countDocuments({});

    const collectionInfo = await database
      .listCollections({
        name: COLLECTION_NAME,
      })
      .toArray();

    const indexes = await collection
      .listIndexes()
      .toArray();

    console.log(
      "[CMAT QA COLLECTION] Initialization completed:",
      {
        database: DATABASE_NAME,
        collection: COLLECTION_NAME,
        documentCount,
        indexes: indexes.map((index) => index.name),
        validator:
          collectionInfo[0]?.options?.validator || null,
      },
    );
  } catch (error) {
    console.error(
      "[CMAT QA COLLECTION] Initialization failed:",
      error instanceof Error
        ? error.stack || error.message
        : String(error),
    );

    process.exitCode = 1;
  } finally {
    const client =
      connection?.client ||
      connection?.mongoClient ||
      null;

    if (
      client &&
      typeof client.close === "function"
    ) {
      try {
        await client.close();

        console.log(
          "[CMAT QA COLLECTION] MongoDB connection closed.",
        );
      } catch (closeError) {
        console.warn(
          "[CMAT QA COLLECTION] Could not close MongoDB connection:",
          closeError instanceof Error
            ? closeError.message
            : String(closeError),
        );
      }
    }
  }
}

initializeCmatQaAgentResponseCollection();