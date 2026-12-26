// Hands-free ordering: listen, answer aloud, listen again.
const closing =
  /^(?:stop|stop listening|bye|goodbye|good bye|end|that.s all|that is all|nothing|i.m done)(?: genie| thanks| thank you)?[.!]?$/i;

export function talkMode({ bar, button, mic, speech, send, notice }) {
  const state = bar.querySelector("[data-state]");
  const act = bar.querySelector("[data-act]");
  let on = false,
    phase = "",
    quiet = 0,
    // Late callbacks from an earlier turn compare against this.
    turn = 0;
  function show(next, text) {
    phase = next;
    bar.dataset.phase = next;
    state.textContent = text;
    act.textContent = next === "speaking" ? "Interrupt" : "Done talking";
    act.hidden = !["listening", "speaking"].includes(next);
  }
  function listen() {
    if (!on) return;
    const mine = ++turn;
    // Opening the microphone takes a moment. Words said before it are lost.
    show("opening", "Opening the microphone");
    mic.listen(
      (heard) => {
        if (!on || mine !== turn) return;
        if (!heard) {
          if (++quiet < 2) return speak("I’m still here. What would you like?");
          return stop("Talk is off. Tap Talk to start again.");
        }
        quiet = 0;
        if (closing.test(heard.trim())) return stop("Talk is off.");
        send(heard);
      },
      stop,
      (event) => {
        if (!on || mine !== turn) return;
        show("listening", event === "hearing" ? "Hearing you" : "Listening");
      },
    );
  }
  function speak(text, how) {
    const mine = ++turn;
    // Say so only once there is something to hear.
    show("preparing", "One moment");
    speech.say(
      text,
      () => {
        // Leave a gap so the microphone never hears the last word.
        if (on && mine === turn)
          setTimeout(() => mine === turn && listen(), 100);
      },
      {
        ...how,
        started: () =>
          on && mine === turn && show("speaking", "Genie is speaking"),
      },
    );
  }
  function start() {
    if (!mic.available || !speech.available)
      return notice(
        "Talking needs Chrome, Edge or Safari with a microphone. You can type instead.",
      );
    on = true;
    speech.unlock();
    quiet = 0;
    bar.hidden = false;
    button.ariaPressed = "true";
    document.body.classList.add("hands-free");
    speak("Hi. What would you like to eat?");
  }
  function stop(message) {
    if (!on) return;
    on = false;
    turn++;
    bar.hidden = true;
    button.ariaPressed = "false";
    document.body.classList.remove("hands-free");
    mic.stop();
    speech.stop();
    if (typeof message === "string") notice(message);
  }
  button.onclick = () => (on ? stop() : start());
  bar.querySelector("[data-end]").onclick = () => stop();
  act.onclick = () => {
    if (phase === "listening") return mic.finish();
    turn++;
    speech.stop();
    listen();
  };
  document.addEventListener("keydown", (e) => {
    if (on && e.key === "Escape") stop();
  });
  return {
    get on() {
      return on;
    },
    thinking() {
      if (!on) return;
      turn++;
      show("thinking", "Genie is thinking");
    },
    speak,
    stop,
  };
}
