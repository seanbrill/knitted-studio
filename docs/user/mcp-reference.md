---
title: MCP reference
order: 13
summary: Every tool the MCP server offers, with its parameters.
status: shipped
---
# MCP reference

This page is built from the server's own list of tools, the same one the [MCP page](/mcp/) shows, so it cannot drift from the server. The desktop app serves them over HTTP, at the address in Settings, Model. From a clone, the server speaks MCP over stdio: run it with `npm run mcp`. See [Using your model](/docs/using-your-model/) to connect either. The server's answer to `initialize` names the version of knitted it is (`serverInfo.version`), so a client can tell which build it is talking to, and `tools/list` marks the tools that only read with `readOnlyHint`. `get_studio_info` says the same version, when the running build was made and when it started: when the app on the computer was built after that, an older copy is still running, and quitting knitted and opening it again starts the new one.

{{mcp-tools}}

## Errors

A tool that cannot do its job replies with a plain message saying what happened and what to do. For example, `preview_pattern` waits while the desktop app downloads its browser, and if the download fails it says why, and that `check_pattern` works without it. While the person has paused models in the studio, a tool that changes something replies that it is paused; the tools that only read still work.

A project, design sheet, frame or pattern can be named instead of given by id, where the name is unique; a design may be left out when the project has only one. An id or a name that is not there is answered with what is: "No design "ds_..." in Cosmic Comics. Cosmic Comics's designs: Website (ds_...)", or "has no design sheet yet: create_design makes one". The design tools' answers end with a `Next:` line giving the ids and the call that usually comes next. The same call refused the same way three times in a row is told so, with where to look instead.

## Sessions

Over HTTP, each `initialize` answers with an `Mcp-Session-Id`. A client that sends it back on each request is shown in the studio as a model of its own, by its own name and colour. Over stdio, each server process is one session.

A session names itself for its work with `set_session_name` before anything else, like "Mothership app redesign": the studio shows that name instead of its app's, on what it does and in Follow. Until it has, any other call (but `get_studio_info`) is answered with what to call, and nothing is done. A name is up to 64 characters, enough for "Mothership: project/task"; where a long one is cut short in the studio, pointing at it shows it whole. Two sessions that choose the same name are numbered ("Mothership app redesign 2"). It can name itself again when its work changes, and keeps its colour. A session that never sends its id back, the studio's own Ask, and a session whose tools came from an older knitted are not asked. A session that has not named itself is never shown by its app's name: it is "A model" until it works in a project, then named for that project, like "Knitted.studio work".
