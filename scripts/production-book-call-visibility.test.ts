import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { eventVisibleThroughCalls } from "../lib/production-book-call-visibility.ts";

type Call = { group: string };
const sees = (group: string) => (call: Call) => call.group === group;
test("no calls and no audience shows to nobody", () => assert.equal(eventVisibleThroughCalls([], sees("cast")), false));
test("no calls but an event audience was chosen: the audience sees it", () => assert.equal(eventVisibleThroughCalls([], sees("cast"), true), true));
test("a call for the viewer's group shows it", () => assert.equal(eventVisibleThroughCalls([{ group: "cast" }, { group: "director" }], sees("cast")), true));
test("calls only for other groups hide it", () => assert.equal(eventVisibleThroughCalls([{ group: "cast" }, { group: "director" }], sees("crew")), false));
