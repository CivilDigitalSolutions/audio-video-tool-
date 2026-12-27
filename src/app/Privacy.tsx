export function Privacy() {
  return (
    <article className="card prose">
      <h1 tabIndex={-1}>Privacy</h1>
      <p>
        <strong>Your recordings, transcripts and results never leave your device.</strong> All analysis runs inside your browser.
        There is no account, no advertising, no analytics and no tracking.
      </p>
      <h2>What is downloaded, and who sees it</h2>
      <p>
        The app, its analysis tools and its speech models all come from this one site, and your browser blocks the app from
        contacting any other. <strong>GitHub Pages</strong> hosts the site. Like any web host, it receives your IP address and the
        names of the files you download, such as a speech model. It receives nothing from your recording.
      </p>
      <h2>What is stored on your device</h2>
      <ul>
        <li>The app itself and any models you download, so that it works offline.</li>
        <li>
          Results, only when you press Save. The recording itself is never stored. Saved CCTV scans include small pictures of the
          people and objects found.
        </li>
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
      <h2>Faces and CCTV</h2>
      <p>
        The app can mark where faces appear in a video. It does not work out who anyone is, compare faces or keep face
        measurements.
      </p>
      <p>
        A CCTV scan finds when people, or types of object that you choose, are in view. It does not recognise people, follow them or tell you whether two sightings are
        the same person. If you scan footage of other people, you are responsible for having a lawful reason and for looking after
        the pictures and reports you export.
      </p>
      <p>
        <a href="#/">Back to the app</a>
      </p>
    </article>
  );
}
