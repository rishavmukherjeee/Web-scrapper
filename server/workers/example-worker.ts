// Example worker file - can be used for background tasks
// This file exists to prevent the tsx watch error for server/workers/*.ts

export interface WorkerTask {
  id: string;
  type: string;
  data: any;
}

export class BackgroundWorker {
  private tasks: WorkerTask[] = [];

  addTask(task: WorkerTask): void {
    this.tasks.push(task);
    console.log(`Task ${task.id} added to worker queue`);
  }

  processTask(taskId: string): void {
    const taskIndex = this.tasks.findIndex(t => t.id === taskId);
    if (taskIndex > -1) {
      const task = this.tasks[taskIndex];
      console.log(`Processing task ${task.id} of type ${task.type}`);
      this.tasks.splice(taskIndex, 1);
    }
  }

  getQueueLength(): number {
    return this.tasks.length;
  }
}

// Export a default worker instance
export const worker = new BackgroundWorker();
