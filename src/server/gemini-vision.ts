import { GoogleGenAI } from '@google/genai';
import type { DetectedSceneObject, NavigationMode } from '../shared/navia-types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface VisionAnalysisResult {
  detections: DetectedSceneObject[];
  sceneSummary: string;
  safetyCaveat: string;
  lightingCondition: 'DAYLIGHT' | 'LOW_LIGHT' | 'NIGHT' | 'INDOOR' | 'UNKNOWN';
  latencyMs: number;
}

export async function analyzeCameraFrame(params: {
  imageBase64: string;
  mimeType: string;
  mode: NavigationMode;
  contextLocation?: string;
}): Promise<VisionAnalysisResult> {
  const startedAt = Date.now();
  const ai = getGeminiClient();

  const cleanBase64 = params.imageBase64.replace(/^data:image\/\w+;base64,/, '');

  const systemInstruction = `You are NAVIA VISION, an environmental awareness computer-vision analyzer for ${params.mode} navigation.
Strictly follow these rules:
1. Identify ONLY objects, people, vehicles, road infrastructure, and hazards genuinely visible in the image. Never invent objects.
2. NEVER perform facial recognition, name individuals, or guess personal identities. Refer to people strictly as "Person", "Pedestrian", or "Group of pedestrians".
3. Do NOT claim precise metric distances from a single monocular RGB image unless an explicit reference allows a conservative rough estimate; otherwise set estimatedDistanceMeters to null and distanceMethod to "UNAVAILABLE_MONOCULAR".
4. Normalize bounding boxes (x, y, width, height) in [0, 1] relative to image top-left.
5. Classify relativeDirection as "LEFT" (x+width/2 < 0.36), "RIGHT" (x+width/2 > 0.64), or "AHEAD".
6. Never state that a crossing or path is guaranteed safe.`;

  const prompt = `Analyze this navigation camera frame for a ${params.mode} user${params.contextLocation ? ` near ${params.contextLocation}` : ''}. Detect pedestrians, vehicles (cars, motorcycles, bicycles, buses, trucks, emergency vehicles), road infrastructure (crosswalks, traffic lights, road signs, sidewalks, doors, bus stops), and hazards (potholes, debris, road construction, barriers, flooded sections, obstacles). Provide a concise spoken scene summary.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction: systemInstruction,
    input: [
      {
        type: 'image',
        mime_type: params.mimeType || 'image/jpeg',
        data: cleanBase64,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    generation_config: {
      thinking_level: 'low',
    },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          sceneSummary: { type: 'string' },
          lightingCondition: {
            type: 'string',
            enum: ['DAYLIGHT', 'LOW_LIGHT', 'NIGHT', 'INDOOR', 'UNKNOWN'],
          },
          detections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                category: {
                  type: 'string',
                  enum: ['PERSON', 'VEHICLE', 'INFRASTRUCTURE', 'HAZARD', 'ENVIRONMENT'],
                },
                confidence: { type: 'number' },
                relativeDirection: { type: 'string', enum: ['LEFT', 'AHEAD', 'RIGHT'] },
                movementTrend: {
                  type: 'string',
                  enum: ['APPROACHING', 'MOVING_AWAY', 'CROSSING', 'STATIONARY', 'UNKNOWN'],
                },
                estimatedDistanceMeters: { type: ['number', 'null'] },
                bbox: {
                  type: 'object',
                  properties: {
                    x: { type: 'number' },
                    y: { type: 'number' },
                    width: { type: 'number' },
                    height: { type: 'number' },
                  },
                  required: ['x', 'y', 'width', 'height'],
                },
              },
              required: [
                'label',
                'category',
                'confidence',
                'relativeDirection',
                'movementTrend',
                'bbox',
              ],
            },
          },
        },
        required: ['sceneSummary', 'lightingCondition', 'detections'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('NAVIA VISION returned an empty analysis response.');
  }

  const parsed = JSON.parse(rawText) as {
    sceneSummary: string;
    lightingCondition: VisionAnalysisResult['lightingCondition'];
    detections: Array<{
      label: string;
      category: DetectedSceneObject['category'];
      confidence: number;
      relativeDirection: DetectedSceneObject['relativeDirection'];
      movementTrend: DetectedSceneObject['movementTrend'];
      estimatedDistanceMeters?: number | null;
      bbox: { x: number; y: number; width: number; height: number };
    }>;
  };

  const detections: DetectedSceneObject[] = (parsed.detections ?? []).map((det, idx) => ({
    trackingId: `${det.category}-${det.relativeDirection}-${idx}-${det.label.toLowerCase().replace(/\s+/g, '_')}`,
    label: det.label,
    category: det.category,
    confidence: Math.max(0, Math.min(1, det.confidence)),
    relativeDirection: det.relativeDirection,
    movementTrend: det.movementTrend,
    estimatedDistanceMeters:
      typeof det.estimatedDistanceMeters === 'number' && Number.isFinite(det.estimatedDistanceMeters)
        ? Number(det.estimatedDistanceMeters.toFixed(1))
        : null,
    distanceMethod:
      typeof det.estimatedDistanceMeters === 'number'
        ? 'CALIBRATED_REFERENCE'
        : 'UNAVAILABLE_MONOCULAR',
    bbox: {
      x: Math.max(0, Math.min(0.95, det.bbox.x)),
      y: Math.max(0, Math.min(0.95, det.bbox.y)),
      width: Math.max(0.03, Math.min(1, det.bbox.width)),
      height: Math.max(0.03, Math.min(1, det.bbox.height)),
    },
  }));

  return {
    detections,
    sceneSummary: parsed.sceneSummary,
    safetyCaveat:
      'Visual detection assists awareness only and cannot guarantee obstacle avoidance or crossing safety.',
    lightingCondition: parsed.lightingCondition ?? 'UNKNOWN',
    latencyMs: Date.now() - startedAt,
  };
}
