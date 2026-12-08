---
title: Characters
order: 4.5
summary: Keep your mascot with its pictures and rules, have your model draw it in new poses that stay on-model, and cut pictures out of their background.
status: partial
note: Characters, New pose, the on-model check and Cut out work through your model now. Their screens in the studio are being designed.
---
# Characters

A character is your mascot, or a figure your posts use again and again. knitted keeps it with its pictures and the rules that must never change, so every new picture of it is the same character.

## Setting one up

Ask your model to set up your character from its pictures in Yarn. It keeps:

- **Its pictures**, each with its view: a front, a three-quarter, a side, a back, an expression or a pose. The front is the one a new pose follows most, so give it first.
- **Its rules**: what must never change, each short enough to check in a picture. "The scarf is always orange", "Two leaves on its head", "Four fingers on each hand".
- **Its description**: its shape and proportions, its colours by part, and its manner.
- **Its style**: flat, 3D render or sketch, as in its pictures.

Pictures on a plain background work best. Cut out, below, takes a plain background away.

## A new pose

Ask your model for your character in a new pose: "Bean waving hello, facing us", "running, seen from the side".

- The pictures that suit the pose are sent with your rules and description to your image provider, the one you set in **Settings**, **Photos and video**. It is charged to your key, and your model can tell you the price first.
- Four tries come back, A to D. They wait to one side and are not in Yarn yet.
- Each try is checked against your character's pictures and rules, by Claude on your Anthropic key, for a few cents more: its shape, proportions, colours and style, and each rule. Your model shows you the tries with what the check said, like "C changed the scarf to blue". The check is advice: you choose.
- The tries you keep go into Yarn, in **Characters**, your character's name, **Poses**. Each says what it was made from, what was asked, and what the check said.
- You can add the tries you keep to your character's pictures, so later poses can follow them.
- Tries you do not keep are cleared after a week.

With a clear background, OpenAI makes the try see-through itself. Google is asked for a plain white background, which knitted then takes away on your computer.

Without an Anthropic key, the tries are still made, and you are told they were not checked.

## Cut out

Your model can cut out a picture's background, kept as a new picture beside it. The original stays as it is.

- It works on pictures with a background of one plain colour all round, like a character on white. A busy background, like a photo of a room, is refused, with why.
- It can smooth the edge, add a sticker outline round it in any colour, and add a soft shadow under it.
- It runs on your computer and costs nothing.

## Your model

Your model uses `list_characters`, `get_character`, `set_character`, `make_pose`, `keep_pose` and `cut_out`. `get_guide` with the topic `characters` has the habits that keep a character on-model. For a model on your own computer, `?tools=characters` is the set for this.
