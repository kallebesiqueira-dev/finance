import { route } from "../lib/api.js";

export function GET(request) {
  return route(request);
}
