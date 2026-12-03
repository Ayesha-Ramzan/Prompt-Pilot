# Prompting knowledge

Shared reference notes that PromptPilot retrieves for matching requests. Each `## ` section is one
chunk: a `Keywords:` line (English and Roman Urdu words that should find it) and a short body.
Keep each body under 900 characters. Never add personal data. This text is public.

Written in our own words from:
- OpenAI, Anthropic and Google Gemini prompt design guides

## Zero-shot, one-shot and few-shot prompting
Keywords: zero-shot, zero shot, one-shot, one shot, few-shot, few shot, example prompting, examples in prompt, misaal, misal
- Zero-shot: a direct instruction with no example. Use it for clear, familiar tasks such as summarising, translating or simple classification.
- One-shot: one example that shows the input and the wanted output. Use it to fix a format or style.
- Few-shot: usually 3 to 5 consistent but varied examples, including an edge case. Use it for nuanced patterns, data extraction or a strict schema.
Start with zero-shot and add examples only when the output misses the pattern. Models copy examples closely, so every example must be correct and in the same format. Examples cost input tokens.

## System, role and contextual prompting
Keywords: system prompt, system prompting, role prompt, role prompting, contextual prompting, persona, system instructions
- System prompting sets behaviour that lasts for the whole conversation: purpose, tone, rules, output format and limits.
- Role prompting gives the model a useful viewpoint, for example "act as a patient maths tutor". Name the expertise and the style. A role guides the answer but does not add facts or real credentials.
- Contextual prompting supplies facts for this one task: audience, goal, situation, constraints and source material.
They combine well: system rules first, then the role, then the task context. Be specific: "explain to a beginner who has never coded, in 150 words" beats "explain simply".

## Temperature, Top-K, Top-P and output length
Keywords: temperature, top-k, top k, top-p, top p, nucleus sampling, sampling, max tokens, output length, model settings, configuration, frequency penalty, presence penalty
- Temperature controls randomness. Low (0 to 0.3): facts, code, data extraction. Middle (0.4 to 0.7): everyday writing and explanations. High (0.8 to 1.0): brainstorming and creative work. Low temperature is steadier but does not guarantee a correct answer.
- Top-K keeps only the K most likely next tokens.
- Top-P keeps the smallest set of likely tokens whose probabilities add up to P, so the set grows when the model is unsure. Usually tune temperature or Top-P, not both at once.
- Maximum output tokens limits length; too low cuts the answer off.
Support differs by model. Gemini 3.6 and newer ignore custom temperature, Top-P and Top-K, so check the model's documentation.

## Six-part prompting framework
Keywords: six-part, six part, prompting framework, prompt framework, better prompt, improve prompt, improve my prompt, prompt behtar, prompt acha, achha prompt
1. Command: begin with a precise action verb (analyse, design, compare, write).
2. Context: who it is for, the goal, constraints and deadline.
3. Logic: what the answer must contain and in what order, for example "list options, compare them, recommend one with a reason".
4. Roleplay: the expert viewpoint to take.
5. Formatting: table, steps, bullets, headings or paragraphs, and the length.
6. Questions: when key details are missing, ask the model to put a few focused questions to you first.
Use only the parts that help. A simple task needs two or three of them; a high-stakes task deserves all six.

## Reasoning techniques
Keywords: chain of thought, cot, step by step, self-consistency, self consistency, step-back, step back, react prompting, tree of thoughts, reasoning, complex problem, logic puzzle, math problem, hisab
- Step-by-step: for maths, logic or multi-stage tasks, work through the problem in order and check the result. Show the user the key steps and the conclusion.
- Step-back: first name the general principle behind the question, then apply it to the case.
- Self-consistency: solve in more than one way and compare; investigate when the results differ.
- Options (tree of thoughts): outline two or three approaches, weigh each, then continue with the strongest.
- ReAct: alternate between deciding what is needed, using a tool such as search, and reading its result. Only possible when the app really provides the tool.
Reasoning models often need only the goal and success criteria.

## Tokens and context window
Keywords: token, tokens, context window, token limit, token limits, save tokens, kam token, tokens bachana
- Tokens are the pieces of text a model reads and writes. In English one token is about 4 characters or three quarters of a word; Urdu and other languages often use more.
- The context window holds the instructions, history, attached material and the reply.
- To save tokens: state the task directly, remove repetition, send only relevant excerpts, summarise long history, start a new chat for a new topic, and ask for the length you need.
- Free tiers also limit requests or tokens per minute and per day. Shorter requests last longer within those limits. Check the provider's current limits.

## Context engineering and AI agents
Keywords: context engineering, ai agent, ai agents, agent banana, agentic, chatbot banana, build a chatbot, knowledge base, rag, guardrails, orchestration
Prompt engineering shapes the instructions. Context engineering gives the model the right information, in the right format, at the right time.
- An agent usually needs: a model, tools, knowledge and memory, input and output (including voice if needed), guardrails, and orchestration with monitoring.
- Manage context in four ways: write down task notes, select only what is relevant, compress long material, and isolate unrelated or private data.
- An agent's instructions should cover role, steps, input format, output format, allowed tools, error and edge cases, and when to hand over to a person.
Retrieving documents adds knowledge to a request; it does not retrain the model.

## Testing and improving prompts
Keywords: test prompt, testing prompts, evaluate prompt, a/b test, compare prompts, iterate prompt, wrong answer, ghalat jawab, hallucination, quality check
- Write down what a good answer must do before testing.
- Check: does it follow the task, is it complete, are facts supported, is the format right, does it respect every limit, is it clear?
- Test several realistic inputs including a hard one. Change one thing at a time and compare versions.
- Common causes of weak output: a vague task, missing context, contradicting instructions, too many constraints, or no output format.
- To reduce invented facts: supply the source, tell the model to say when the source does not cover something, and verify important claims yourself. No prompt removes errors completely.

## Image prompt craft
Keywords: image prompt, picture prompt, photo prompt, logo, poster, thumbnail, illustration, tasveer, image banao, photo banao
Describe in this order, using only what matters: main subject and action; setting and background; composition and framing; camera viewpoint; style or medium; lighting and mood; colours; exact text in quotes; aspect ratio.
- Prefer concrete visible details to words like "beautiful" or "best quality".
- Remove style words that contradict each other.
- When editing a reference image, say what must stay recognisable, then list only the changes.
- Image models often misspell long text, so keep wording in the image short.

## Video prompt craft
Keywords: video prompt, video banana, reel, video script, cinematic, camera movement, video generation
Write one shot at a time: framing and camera movement; subject and the single main action; setting; lighting and mood; audio, dialogue or music; pacing and duration.
Keep short clips to one main action. Repeat the identifying details of a character or product in every shot so they stay consistent. For a longer video, make a numbered shot list first, then one prompt per shot.

## App and UI prompts
Keywords: ui prompt, app banana, app banani, website banana, landing page, dashboard, frontend, web app, ui design, ux
Give a compact specification: the goal; the user; the page or flow; main components and states (empty, loading, error); design constraints such as colours and layout; mobile and accessibility needs; sample data; and acceptance criteria that can be checked.
Ask for one feature per iteration. After each result, compare it with the criteria and report the exact mismatch or error message before asking for a fix. For a large app idea, ask for a plan and a smallest working version first.

## Gemini Interactions API
Keywords: gemini api, gemini interactions, interactions api, system_instruction, generation_config, thinking_level, max_output_tokens, store false, gemini image input, gemini token usage
- Gemini's current text endpoint is `POST /v1beta/interactions`. Put `system_instruction` and `input` at the top level of the request.
- Put `max_output_tokens` and `thinking_level` inside `generation_config`. Gemini 4 and Gemini 3.6 or newer ignore custom temperature, Top-P and Top-K, so leave them out.
- Send an inline image as an input item with `type` image, base64 `data` and a `mime_type`. Use the Files API for very large requests or big PDFs.
- Set `store=false` when your app keeps its own chat history, so Google does not keep interaction state for you.
- Read token use from `total_input_tokens`, `total_output_tokens` and `total_tokens`.
Source: https://ai.google.dev/gemini-api/docs/interactions

## OpenAI-compatible APIs
Keywords: openai compatible, openai-compatible, chat completions, chat/completions, base url, custom provider, other provider, api format, compatible api
- "OpenAI-compatible" only means a provider copies one request format: a base URL, a `/chat/completions` route, a Bearer key header, and a `messages` list in the request. It does not mean every feature matches.
- Model names, context sizes, image support, streaming details and prices differ by provider. Check the provider's own documentation instead of assuming.
- Many providers also list their models at `/models`, but prices are usually not shown there, so check billing in the provider's dashboard.
- A prompt cannot switch on a feature the model or endpoint does not offer.
Source: https://platform.openai.com/docs/api-reference/chat
