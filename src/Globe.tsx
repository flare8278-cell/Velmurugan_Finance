import {useEffect, useState} from 'react';

export function Globe() {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!document.querySelector('.vc-splash')) {
      setReady(true);
      return;
    }

    const startVideo = () => setReady(true);
    window.addEventListener('vc:splash-finished', startVideo, {once: true});
    return () => window.removeEventListener('vc:splash-finished', startVideo);
  }, []);

  return (
    <div className="interactive-globe-container" aria-hidden="true" style={{pointerEvents: 'none'}}>
      {failed || !ready ? (
        <img className="login-earth-video" src="/earth-rotating-poster.jpg" alt="" />
      ) : (
        <video
          className="login-earth-video"
          src="/earth-rotating.mp4"
          poster="/earth-rotating-poster.jpg"
          autoPlay
          muted
          loop
          playsInline
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

export default Globe;
