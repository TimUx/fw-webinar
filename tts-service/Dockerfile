FROM python:3.15-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Create directories for models and cache
RUN mkdir -p /app/models /app/cache

# Copy requirements and install Python dependencies (including piper-tts)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# The service usually runs without internet access, therefore the voices are part of the image
RUN python -m piper_tts.download_voices --download-dir /opt/piper-models \
    de_DE-thorsten-medium de_DE-thorsten-high

# Copy application
COPY app.py speech_text.py aussprache.json ./

# Expose port
EXPOSE 5000

# Run the application
CMD ["python", "app.py"]