# Compare the base and trained Qwen3 in normal chat

Approved 17 December 2026. Use `llm --compare` for a continuing local conversation with two labelled replies to every message. The aim is to see what changed after the 17 December training run, including on follow-ups.

## Approaches

Use the existing terminal entry point and load both models once inside a dedicated local process. This costs about 13 gigabytes for the two sets of weights at the experiment's precision. The normal server loads a single configured model and switching it would displace Qwen4. The standard verifier can send text off the machine and rewrite answers. Leave both services and normal command behaviour alone.

## Behaviour

Use the base checkpoint recorded by the completed run and its selected trained weights. Apply the same ordinary chat template and generation settings to each. Omit the experiment's maths instructions. Print Base then Trained. The two models take turns generating and stay loaded. Each sees the user's messages and only its own past replies. The histories live in memory for this session. `/reset` clears both histories. `exit`, `quit` or end of input closes the session. Report missing model files or failed generation locally. Avoid saving a partial turn for only one side.

## Acceptance

Exercise the real command for at least two turns and a reset. Verify with distinct test replies that neither model receives the other's answers, both receive each prompt once and normal chat still works. Leave the trained checkpoint, default model and cloud settings untouched.
