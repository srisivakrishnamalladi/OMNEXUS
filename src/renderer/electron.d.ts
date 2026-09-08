interface Window {
  omnexusAI: {
    generate(prompt: string): Promise<string>;
  };
}