import 'dotenv/config';
import {
  classifyGeminiError,
  createGeminiClient,
  getConfiguredGeminiModel,
  listContentGenerationModels,
  normalizeModelName,
  selectFreeTierModel,
} from './gemini.js';

async function main(): Promise<void> {
  const client = createGeminiClient();
  console.log('Checking Gemini API connectivity and available content-generation models...');

  const models = await listContentGenerationModels(client);
  if (models.length === 0) {
    throw new Error('The API key returned no models supporting content generation.');
  }

  console.log(`Found ${models.length} model(s) supporting content generation:`);
  for (const model of models) {
    const name = normalizeModelName(model.name);
    if (name) {
      console.log(`- ${name}${model.displayName ? ` (${model.displayName})` : ''}`);
    }
  }

  const selectedModel = selectFreeTierModel(models, getConfiguredGeminiModel());
  console.log(`Testing actual content generation with ${selectedModel}...`);

  const response = await client.models.generateContent({
    model: selectedModel,
    contents: 'Reply with exactly: ScopeTwin Gemini connectivity test passed.',
  });
  const generatedText = response.text?.trim();
  if (!generatedText) {
    throw new Error(`Model "${selectedModel}" returned no text.`);
  }

  console.log(`Generation succeeded with ${selectedModel}:`);
  console.log(generatedText);
}

main().catch((error: unknown) => {
  const failure = classifyGeminiError(error);
  console.error(`Gemini test failed [${failure.code}]: ${failure.message}`);
  process.exitCode = 1;
});
