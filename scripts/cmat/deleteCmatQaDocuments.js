import { setProcessEnvironment } from "../configActions.js";
import { connectToDatabase } from "../../db/connection.js";

const DATABASE_NAME = "team-cmat-db";
const COLLECTION_NAME = "CMAT_QAAgent_Response";

async function getDatabase() {
  const connection = await connectToDatabase(
    DATABASE_NAME,
  );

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

async function deleteCmatQaDocuments() {
  let connection = null;

  try {
    await setProcessEnvironment();

    const result = await getDatabase();

    connection = result.connection;
    const database = result.database;

    const collection = database.collection(
      COLLECTION_NAME,
    );

    const beforeCount =
      await collection.countDocuments({});

    /*
     * Deletes documents only.
     * The database, collection, validator, and indexes remain.
     */
    const deleteResult =
      await collection.deleteMany({});

    const remainingCount =
      await collection.countDocuments({});

    console.log(
      "[CMAT QA DELETE] Documents deleted successfully:",
      {
        database: DATABASE_NAME,
        collection: COLLECTION_NAME,
        beforeCount,
        deletedCount: deleteResult.deletedCount,
        remainingCount,
      },
    );
  } catch (error) {
    console.error(
      "[CMAT QA DELETE] Failed:",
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
          "[CMAT QA DELETE] MongoDB connection closed.",
        );
      } catch (closeError) {
        console.warn(
          "[CMAT QA DELETE] Could not close MongoDB connection:",
          closeError instanceof Error
            ? closeError.message
            : String(closeError),
        );
      }
    }
  }
}

deleteCmatQaDocuments();