import assert from "node:assert";
import { whoseNumber } from "../web/camera.js";

const team = (a, b) => [{ number: a }, { number: b }];
assert.equal(whoseNumber("43", team(10, 43)).number, 43);
assert.equal(whoseNumber("The number is 48.", team(10, 43)).number, 43);   // one digit misread
assert.equal(whoseNumber("1", team(1, 81)).number, 1);
assert.equal(whoseNumber("8", team(1, 81)).number, 81);                    // half of it was hidden
assert.equal(whoseNumber("no number", team(1, 81)), null);
assert.equal(whoseNumber("99", team(12, 63)), null);
