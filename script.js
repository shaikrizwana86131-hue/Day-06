const choices = {
  rock: { emoji: "✊", beats: "scissors" },
  paper: { emoji: "✋", beats: "rock" },
  scissors: { emoji: "✌️", beats: "paper" }
};

const choiceButtons = document.querySelectorAll(".choice-button");
const playerHand = document.querySelector("#player-hand");
const computerHand = document.querySelector("#computer-hand");
const resultMessage = document.querySelector("#result-message");
const playerScoreDisplay = document.querySelector("#player-score");
const computerScoreDisplay = document.querySelector("#computer-score");
const arena = document.querySelector(".arena");
const resetButton = document.querySelector("#reset-button");
const cameraVideo = document.querySelector("#camera-video");
const cameraPlaceholder = document.querySelector("#camera-placeholder");
const cameraLiveLabel = document.querySelector("#camera-live-label");
const cameraStatus = document.querySelector("#camera-status");
const startCameraButton = document.querySelector("#start-camera");
const stopCameraButton = document.querySelector("#stop-camera");

let playerScore = 0;
let computerScore = 0;
let roundInProgress = false;
let cameraStream = null;
let gestureRecognizer = null;
let detectionFrame = null;
let cameraSession = 0;
let lastInferenceAt = 0;
let currentGesture = null;
let gestureStartedAt = 0;
let gestureArmed = true;
let noGestureSince = 0;

const gestureChoices = {
  Closed_Fist: "rock",
  Open_Palm: "paper",
  Victory: "scissors"
};
const gestureHoldDuration = 850;
const gestureReleaseDuration = 450;

function playRound(playerChoice) {
  if (roundInProgress) return false;

  roundInProgress = true;
  choiceButtons.forEach((button) => {
    button.disabled = true;
  });
  arena.className = "arena shake";
  resultMessage.textContent = "Ready...";

  window.setTimeout(() => {
    const options = Object.keys(choices);
    const computerChoice = options[Math.floor(Math.random() * options.length)];
    const playerWins = choices[playerChoice].beats === computerChoice;
    const isDraw = playerChoice === computerChoice;

    playerHand.textContent = choices[playerChoice].emoji;
    computerHand.textContent = choices[computerChoice].emoji;
    playerHand.setAttribute("aria-label", `You chose ${playerChoice}`);
    computerHand.setAttribute("aria-label", `Computer chose ${computerChoice}`);

    if (isDraw) {
      arena.className = "arena result-draw";
      resultMessage.textContent = "It’s a draw!";
    } else if (playerWins) {
      playerScore += 1;
      playerScoreDisplay.textContent = playerScore;
      arena.className = "arena result-win";
      resultMessage.textContent = "You win this round!";
      bumpScore(playerScoreDisplay);
    } else {
      computerScore += 1;
      computerScoreDisplay.textContent = computerScore;
      arena.className = "arena result-lose";
      resultMessage.textContent = "Computer wins this round!";
      bumpScore(computerScoreDisplay);
    }

    playerHand.classList.remove("reveal");
    computerHand.classList.remove("reveal");
    void playerHand.offsetWidth;
    playerHand.classList.add("reveal");
    computerHand.classList.add("reveal");

    roundInProgress = false;
    choiceButtons.forEach((button) => {
      button.disabled = false;
    });
  }, 650);
  return true;
}

function bumpScore(scoreElement) {
  scoreElement.classList.remove("bump");
  void scoreElement.offsetWidth;
  scoreElement.classList.add("bump");
  window.setTimeout(() => scoreElement.classList.remove("bump"), 350);
}

function resetGame() {
  if (roundInProgress) return;

  playerScore = 0;
  computerScore = 0;
  playerScoreDisplay.textContent = "0";
  computerScoreDisplay.textContent = "0";
  playerHand.textContent = "✊";
  computerHand.textContent = "✊";
  playerHand.setAttribute("aria-label", "Your choice");
  computerHand.setAttribute("aria-label", "Computer choice");
  resultMessage.textContent = "Choose your move";
  arena.className = "arena";
}

function setCameraStatus(message, isError = false) {
  cameraStatus.textContent = message;
  cameraStatus.classList.toggle("is-error", isError);
}

async function startCamera() {
  const session = ++cameraSession;
  startCameraButton.disabled = true;
  setCameraStatus("Requesting camera access...");

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera access requires a modern browser on localhost or HTTPS.");
    }

    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user" }
    });

    if (session !== cameraSession) {
      cameraStream.getTracks().forEach((track) => track.stop());
      return;
    }

    cameraVideo.srcObject = cameraStream;
    cameraVideo.hidden = false;
    cameraPlaceholder.hidden = true;
    cameraLiveLabel.hidden = false;
    stopCameraButton.hidden = false;
    await cameraVideo.play();

    setCameraStatus("Loading hand recognition...");
    const visionTasks = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/vision_bundle.mjs"
    );
    const vision = await visionTasks.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm"
    );
    const recognizer = await visionTasks.GestureRecognizer.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task"
      },
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: 0.65,
      minHandPresenceConfidence: 0.65,
      minTrackingConfidence: 0.65
    });

    if (session !== cameraSession) {
      recognizer.close();
      return;
    }

    gestureRecognizer = recognizer;
    lastInferenceAt = 0;
    currentGesture = null;
    gestureStartedAt = 0;
    gestureArmed = true;
    noGestureSince = 0;
    setCameraStatus("Show one hand to the camera. Hold your gesture to play!");
    detectionFrame = window.requestAnimationFrame(detectGesture);
  } catch (error) {
    if (session !== cameraSession) return;

    let message = "Could not start the camera. Check your camera and internet connection, then try again.";
    if (error.name === "NotAllowedError") {
      message = "Camera access was denied. Allow camera access in your browser and try again.";
    } else if (error.name === "NotFoundError") {
      message = "No camera was found. Connect a camera and try again.";
    } else if (error.name === "NotReadableError") {
      message = "Your camera is being used by another app. Close it and try again.";
    } else if (error.message && error.message.includes("localhost or HTTPS")) {
      message = error.message;
    }

    stopCamera(message, true);
  } finally {
    if (session === cameraSession) {
      startCameraButton.disabled = false;
    }
  }
}

function detectGesture() {
  if (!gestureRecognizer || !cameraVideo.srcObject) return;

  const now = performance.now();
  if (cameraVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && now - lastInferenceAt >= 100) {
    lastInferenceAt = now;
    const prediction = gestureRecognizer.recognizeForVideo(cameraVideo, now);
    const category = prediction.gestures?.[0]?.[0];
    const choice = category && category.score >= 0.65
      ? gestureChoices[category.categoryName]
      : null;
    updateGesture(choice, now);
  }

  detectionFrame = window.requestAnimationFrame(detectGesture);
}

function updateGesture(choice, now) {
  if (!choice) {
    currentGesture = null;
    gestureStartedAt = 0;

    if (!gestureArmed) {
      if (!noGestureSince) noGestureSince = now;
      if (now - noGestureSince >= gestureReleaseDuration) {
        gestureArmed = true;
        noGestureSince = 0;
        setCameraStatus("Ready! Show your next hand gesture.");
      }
    } else {
      setCameraStatus("Show rock ✊, paper ✋, or scissors ✌️ to the camera.");
    }
    return;
  }

  noGestureSince = 0;
  if (!gestureArmed) {
    setCameraStatus("Move your hand out of frame to play again.");
    return;
  }

  if (choice !== currentGesture) {
    currentGesture = choice;
    gestureStartedAt = now;
  }

  const remaining = Math.max(0, gestureHoldDuration - (now - gestureStartedAt));
  if (remaining > 0) {
    setCameraStatus(`${capitalize(choice)} detected — hold for ${(remaining / 1000).toFixed(1)}s...`);
    return;
  }

  if (playRound(choice)) {
    gestureArmed = false;
    currentGesture = null;
    setCameraStatus(`You played ${capitalize(choice)}! Move your hand out of frame for the next round.`);
  } else {
    gestureStartedAt = now;
  }
}

function stopCamera(message = "Camera is off. Start it any time to play with gestures.", isError = false) {
  cameraSession += 1;
  if (detectionFrame !== null) {
    window.cancelAnimationFrame(detectionFrame);
    detectionFrame = null;
  }
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  if (gestureRecognizer) {
    gestureRecognizer.close();
    gestureRecognizer = null;
  }

  cameraVideo.srcObject = null;
  cameraVideo.hidden = true;
  cameraPlaceholder.hidden = false;
  cameraLiveLabel.hidden = true;
  stopCameraButton.hidden = true;
  startCameraButton.disabled = false;
  currentGesture = null;
  gestureStartedAt = 0;
  gestureArmed = true;
  noGestureSince = 0;
  setCameraStatus(message, isError);
}

function capitalize(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

choiceButtons.forEach((button) => {
  button.addEventListener("click", () => playRound(button.dataset.choice));
});

resetButton.addEventListener("click", resetGame);
startCameraButton.addEventListener("click", startCamera);
stopCameraButton.addEventListener("click", () => stopCamera());
window.addEventListener("pagehide", () => stopCamera());
