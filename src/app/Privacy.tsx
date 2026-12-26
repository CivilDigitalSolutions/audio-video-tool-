export function Privacy() {
  return (
    <article className="card prose">
      <h1 tabIndex={-1}>Privacy</h1>
      <p>
        <strong>Your recordings, transcripts and results never leave your device.</strong> All analysis runs inside your browser.
        There is no account, no advertising, no analytics and no tracking.
      </p>
      <h2>What is downloaded, and who sees it</h2>
      <p>Two services send files to your browser. Like any website, each one receives your IP address when it does.</p>
      <ul>
        <li>
          <strong>GitHub Pages</strong> hosts this app and its analysis tools.
        </li>
        <li>
          <strong>Hugging Face</strong> hosts the speech models. Your browser contacts it only after you agree to a download. The
          request asks for a model file and contains nothing from your recording.
        </li>
      </ul>
      <h2>What is stored on your device</h2>
      <ul>
        <li>The app itself and any models you download, so that it works offline.</li>
        <li>Results, only when you press Save. The recording itself is never stored.</li>
      </ul>
      <p>
        You can delete both at any time under “Saved on this device”. Clearing this site’s data in your browser also removes
        everything. Anyone who can use this browser profile can open results you have saved.
      </p>
      <p>
        Other websites cannot read this data, with one exception: apps published by the same GitHub account share this site’s
        address, so your browser treats them as one site. For sensitive recordings, export your results and do not press Save.
      </p>
      <h2>Microphone</h2>
      <p>The app asks for the microphone only when you press Record, and turns it off when you stop.</p>
      <h2>Faces</h2>
      <p>
        The app can mark where faces appear in a video. It does not work out who anyone is, compare faces or keep face
        measurements.
      </p>
      <p>
        <a href="#/">Back to the app</a>
      </p>
    </article>
  );
}
