import { analyzePrivacy } from "./index";

const input =
  "Send the report to siva@example.com. My phone is +91 98765 43210 and password: SuperSecret123";

const result = analyzePrivacy(input);

console.log("Original:", result.original);
console.log("Sanitized:", result.sanitized);
console.log("Sensitivity:", result.sensitivity);
console.log("Detected:", result.detectedItems);