"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AIRouter = void 0;
const local_1 = require("./local");
class AIRouter {
    localProvider;
    constructor() {
        this.localProvider = new local_1.LocalAIProvider();
    }
    async generate(request, mode = "local-only") {
        if (mode === "local-only") {
            return this.localProvider.generate(request);
        }
        if (mode === "ask-cloud") {
            // Cloud routing will be added after
            // the permission system is implemented.
            return this.localProvider.generate(request);
        }
        // Cloud provider will be added here.
        return this.localProvider.generate(request);
    }
}
exports.AIRouter = AIRouter;
