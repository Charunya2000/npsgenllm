import Assistants from "./Assistants";
import CMATAssistant from "../../cmat/CMATAssistant";

export default async function Page({ params }) {
  const { teamName, assistantName } = await params;

  if (teamName === "nps" && assistantName === "cmat") {
    return <CMATAssistant />;
  }

  return <Assistants />;
}