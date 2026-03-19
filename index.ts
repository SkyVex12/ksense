import axios, { AxiosError } from "axios";

const API_KEY = "ak_5046cd0046e2aefa86179e90b68ada417050b9f570c2ef74";
const BASE_URL = "https://assessment.ksensetech.com/api";

const PAGE_SIZE = 5;
const MAX_RETRIES = 8;
const REQUEST_GAP_MS = 1200;
const DEFAULT_RETRY_MS = 1500;
const MAX_PAGES = 100;

type Primitive = string | number | null | undefined;

type Patient = {
  patient_id?: string;
  age?: Primitive;
  blood_pressure?: Primitive;
  temperature?: Primitive;
  [key: string]: unknown;
};

type SubmissionPayload = {
  high_risk_patients: string[];
  fever_patients: string[];
  data_quality_issues: string[];
};

console.log("Script started...");

const http = axios.create({
  baseURL: BASE_URL,
  timeout: 15000,
  headers: {
    "x-api-key": API_KEY,
    "Content-Type": "application/json",
  },
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelay(error: unknown, attempt: number): number {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const data = error.response?.data as
      | { retry_after?: number | string }
      | undefined;

    if (status === 429) {
      const retryAfterSec = Number(data?.retry_after);
      if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
        return retryAfterSec * 1000 + 500;
      }
      return 10000;
    }

    if (status !== undefined && status >= 500 && status <= 599) {
      return Math.min(DEFAULT_RETRY_MS * Math.pow(2, attempt), 15000);
    }
  }

  return DEFAULT_RETRY_MS;
}

function isRetryable(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  return (
    status === 429 || (status !== undefined && status >= 500 && status <= 599)
  );
}

async function getWithRetry<T>(url: string): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      console.log(`GET ${url} (attempt ${attempt + 1}/${MAX_RETRIES})`);
      const response = await http.get<T>(url);
      console.log(`GET ${url} success`);
      return response.data;
    } catch (error) {
      lastError = error;
      console.error(`GET ${url} failed on attempt ${attempt + 1}`);

      if (axios.isAxiosError(error)) {
        console.error("Status:", error.response?.status);
        console.error("Message:", error.message);
        console.error("Response data:", error.response?.data);
      }

      if (!isRetryable(error) || attempt === MAX_RETRIES - 1) {
        throw error;
      }

      const delay = getRetryDelay(error, attempt);
      console.log(`Retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }

  throw lastError;
}

async function postWithRetry<T>(url: string, body: unknown): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      console.log(`POST ${url} (attempt ${attempt + 1}/${MAX_RETRIES})`);
      const response = await http.post<T>(url, body);
      console.log(`POST ${url} success`);
      return response.data;
    } catch (error) {
      lastError = error;
      console.error(`POST ${url} failed on attempt ${attempt + 1}`);

      if (axios.isAxiosError(error)) {
        console.error("Status:", error.response?.status);
        console.error("Message:", error.message);
        console.error("Response data:", error.response?.data);
      }

      if (!isRetryable(error) || attempt === MAX_RETRIES - 1) {
        throw error;
      }

      const delay = getRetryDelay(error, attempt);
      console.log(`Retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }

  throw lastError;
}

function toTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseNumericValue(value: Primitive): number | null {
  if (value === null || value === undefined) return null;

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const normalized = trimmed.replace(/,/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBloodPressure(
  value: Primitive,
): { systolic: number; diastolic: number } | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!match) return null;

  const systolic = Number(match[1]);
  const diastolic = Number(match[2]);

  if (!Number.isFinite(systolic) || !Number.isFinite(diastolic)) return null;

  return { systolic, diastolic };
}

function getBloodPressureScore(bp: Primitive): number {
  const parsed = parseBloodPressure(bp);
  if (!parsed) return 0;

  const { systolic, diastolic } = parsed;

  if (systolic >= 140 || diastolic >= 90) return 3;
  if (
    (systolic >= 130 && systolic <= 139) ||
    (diastolic >= 80 && diastolic <= 89)
  )
    return 2;
  if (systolic >= 120 && systolic <= 129 && diastolic < 80) return 1;
  if (systolic < 120 && diastolic < 80) return 0;

  return 0;
}

function getTemperatureScore(temp: Primitive): number {
  const value = parseNumericValue(temp);
  if (value === null) return 0;
  if (value >= 101.0) return 2;
  if (value >= 99.6) return 1;
  return 0;
}

function getAgeScore(age: Primitive): number {
  const value = parseNumericValue(age);
  if (value === null) return 0;
  if (value > 65) return 2;
  if (value >= 40 && value <= 65) return 1;
  return 0;
}

function hasInvalidData(patient: Patient): boolean {
  const ageInvalid = parseNumericValue(patient.age) === null;
  const tempInvalid = parseNumericValue(patient.temperature) === null;
  const bpInvalid = parseBloodPressure(patient.blood_pressure) === null;
  return ageInvalid || tempInvalid || bpInvalid;
}

function isFeverPatient(patient: Patient): boolean {
  const temp = parseNumericValue(patient.temperature);
  return temp !== null && temp >= 99.6;
}

function getTotalRiskScore(patient: Patient): number {
  return (
    getBloodPressureScore(patient.blood_pressure) +
    getTemperatureScore(patient.temperature) +
    getAgeScore(patient.age)
  );
}

function normalizePatientsResponse(payload: unknown): Patient[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is Patient => typeof item === "object" && item !== null,
    );
  }

  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;

    for (const key of ["patients", "data", "results", "items"]) {
      const value = obj[key];
      if (Array.isArray(value)) {
        return value.filter(
          (item): item is Patient => typeof item === "object" && item !== null,
        );
      }
    }
  }

  return [];
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

async function fetchAllPatients(): Promise<Patient[]> {
  const allPatients: Patient[] = [];

  for (let page = 1; page <= MAX_PAGES; page++) {
    console.log(`Fetching page ${page}...`);

    const raw = await getWithRetry<unknown>(
      `/patients?page=${page}&limit=${PAGE_SIZE}`,
    );
    const patients = normalizePatientsResponse(raw);

    console.log(`Page ${page} returned ${patients.length} patients`);

    if (patients.length === 0) {
      break;
    }

    allPatients.push(...patients);

    if (patients.length < PAGE_SIZE) {
      break;
    }

    await sleep(REQUEST_GAP_MS);
  }

  return allPatients;
}

function buildSubmissionPayload(patients: Patient[]): SubmissionPayload {
  const highRiskPatients: string[] = [];
  const feverPatients: string[] = [];
  const dataQualityIssues: string[] = [];

  for (const patient of patients) {
    const patientId = toTrimmedString(patient.patient_id);
    if (!patientId) continue;

    const totalRisk = getTotalRiskScore(patient);

    if (totalRisk >= 4) {
      highRiskPatients.push(patientId);
    }

    if (isFeverPatient(patient)) {
      feverPatients.push(patientId);
    }

    if (hasInvalidData(patient)) {
      dataQualityIssues.push(patientId);
    }
  }

  return {
    high_risk_patients: uniqueSorted(highRiskPatients),
    fever_patients: uniqueSorted(feverPatients),
    data_quality_issues: uniqueSorted(dataQualityIssues),
  };
}

async function main(): Promise<void> {
  try {
    console.log("Starting fetch...");

    const patients = await fetchAllPatients();

    console.log(`Total patients fetched: ${patients.length}`);

    if (patients.length === 0) {
      throw new Error("No patients were returned by the API.");
    }

    const payload = buildSubmissionPayload(patients);

    console.log("Payload:");
    console.log(JSON.stringify(payload, null, 2));

    const result = await postWithRetry<unknown>("/submit-assessment", payload);

    console.log("Submission response:");
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    if (axios.isAxiosError(error)) {
      const err = error as AxiosError;
      console.error("Axios error status:", err.response?.status);
      console.error("Axios error data:", err.response?.data);
      console.error("Axios error message:", err.message);
    } else {
      console.error("Unexpected error:", error);
    }
    process.exit(1);
  }
}

void main();
