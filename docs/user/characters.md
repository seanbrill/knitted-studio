---
title: Characters
order: 4.5
summary: Keep your mascot with its pictures and rules, have your model draw it in new poses that stay on-model, make it a 3D model, and cut pictures out of their background.
status: partial
note: Characters, New pose, the on-model check, 3D models and Cut out work through your model now. Their screens in the studio are being designed. Making a 3D model follows Tripo's and Meshy's published API and has not yet been tried with a real key.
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

## A 3D model of it

Your model can make your character a 3D model, to place in a 3D scene: from its front picture with Tripo, or from up to four of its pictures, front first, with Meshy. It uses your own key, which you add in **Settings**, **Photos and video**.

- It is textured, and rigged with Mixamo's bones so it can be posed later, unless the provider says it cannot be rigged. Then it is kept without a rig, and you are told.
- It costs about $0.55 with Tripo (a model and its rig), or about $0.72 with Meshy on its Pro plan, charged to your key. Your model can tell you the price first. Meshy's API needs its Pro plan or higher.
- It takes a few minutes. It goes into Yarn, in **Characters**, your character's name, **3D**, and becomes your character's model.
- It is drawn from the front, the side and the back, and checked against your character's pictures by Claude on your Anthropic key, as a new pose is. What the check said is kept with it.
- It counts toward your limits in **Settings**, **Spending**, as **3D models**.

A character drawn standing, arms a little out from its body, on a plain background, makes the best model.

## Posing its 3D model

Your model can pose your character's 3D model and show it to you from the front, three-quarter and side. It is drawn on your computer and costs nothing.

- It starts from a pose: standing, T-pose, waving, cheering, pointing, pointing up, thumbs up, thinking, shrugging, hands on hips, welcoming, jumping, sitting, walking, running or bowing. Where one hand leads, it is the right; mirrored, the left.
- Then it can point any limb in words: an arm "up and out", a thigh "forward and down", the head "forward". Left and right are your character's own.
- It can keep one view as a picture on a see-through background, in Yarn, in **Characters**, your character's name, **Poses**.
- A new pose can follow that picture: the pose is taken from it, and your character is drawn as it looks in its own pictures and style. It is the surest way to a pose that is hard to put into words. The kept pose says it was made from the picture it followed.
- In a 3D scene, your character's model can take the same poses.

It works on a model rigged with Mixamo's bones, as Make a 3D model makes them. A model without a rig is drawn as it is, and you are told it could not be posed.

## Cut out

Your model can cut out a picture's background, kept as a new picture beside it. The original stays as it is.

- It works on pictures with a background of one plain colour all round, like a character on white. A busy background, like a photo of a room, is refused, with why.
- It can smooth the edge, add a sticker outline round it in any colour, and add a soft shadow under it.
- It runs on your computer and costs nothing.

## Your model

Your model uses `list_characters`, `get_character`, `set_character`, `make_pose`, `keep_pose`, `make_3d_model`, `pose_model` and `cut_out`. `get_guide` with the topic `characters` has the habits that keep a character on-model. For a model on your own computer, `?tools=characters` is the set for this.
