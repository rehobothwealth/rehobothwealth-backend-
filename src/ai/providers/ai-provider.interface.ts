export interface AiProvider {
  readonly name: string;
  generateText(prompt: string): Promise<string>;
}
