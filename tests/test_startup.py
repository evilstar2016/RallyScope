"""Run after setup from the repository root without any match footage."""
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np

import people
import server
from ingest import ROOT


class StartupTest(unittest.TestCase):
    def test_empty_library(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DATA", Path(tmp)):
            with server.app.test_client() as client:
                for path in ("/", "/static/app.js", "/static/velocity.js", "/static/ui.css"):
                    with client.get(path) as response:
                        self.assertEqual(response.status_code, 200, path)
                self.assertEqual(client.get("/api").get_json(), [])
                self.assertEqual(client.post("/import").status_code, 403)
                self.assertEqual(client.get("/api/missing/play.mp4").status_code, 404)

    def test_person_model(self):
        net = cv2.dnn.readNet(str(ROOT / "person.onnx"))
        self.assertEqual(people.detect(net, np.zeros((360, 640, 3), np.uint8)), [])

    def test_detector_frame_count(self):
        # Two uniform YUV420 frames must produce two empty detection records.
        frames = bytes([128]) * (64 * 64 * 3)
        output = subprocess.check_output([ROOT / "detect", "64", "64"], input=frames)
        self.assertEqual(output, b"\n\n")
