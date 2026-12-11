import { setProcessEnvironment } from "../configActions.js";
import { connectToDatabase } from "../../db/connection.js";

const DATABASE_NAME = "team-cmat-db";
const COLLECTION_NAME = "CMAT_QAAgent_Response";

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

function summarizeDocument(document) {
  return {
    _id: document._id?.toString?.() || String(document._id),
    sessionId: document.sessionId,
    fileName: document.fileName,
    extension: document.extension,
    isPreQA: document.isPreQA,
    preQARefFileName: document.preQARefFileName,
    uploadedAt: document.uploadedAt,
    updatedAt: document.updatedAt,
    status: document.status,
    rawResponseCount: Array.isArray(document.rawResponse)
      ? document.rawResponse.length
      : 0,
    firstQaItem: Array.isArray(document.rawResponse)
      ? document.rawResponse[0] || null
      : null,
  };
}

async function checkCmatQaCollection() {
  let connection = null;

  try {
    await setProcessEnvironment();

    const result = await getDatabase();

    connection = result.connection;
    const database = result.database;

    const collection = database.collection(
      COLLECTION_NAME,
    );

    const documentCount =
      await collection.countDocuments({});

    const documents = await collection
      .find({})
      .sort({
        updatedAt: -1,
      })
      .limit(10)
      .toArray();

    console.log(
      "[CMAT QA CHECK] Collection summary:",
      {
        database: DATABASE_NAME,
        collection: COLLECTION_NAME,
        documentCount,
      },
    );

    if (documents.length === 0) {
      console.log(
        "[CMAT QA CHECK] No documents found.",
      );

      return;
    }

    console.log(
      "[CMAT QA CHECK] Latest documents:",
    );

    documents.forEach((document, index) => {
      console.log(
        `\nDocument ${index + 1}:`,
        JSON.stringify(
          summarizeDocument(document),
          null,
          2,
        ),
      );
    });
  } catch (error) {
    console.error(
      "[CMAT QA CHECK] Failed:",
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
      await client.close();

      console.log(
        "[CMAT QA CHECK] MongoDB connection closed.",
      );
    }
  }
}

checkCmatQaCollection();